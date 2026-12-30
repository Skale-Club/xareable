import type Stripe from "stripe";
import type { createAdminSupabase } from "../supabase.js";
import { captureException } from "../lib/observability.js";

type Db = ReturnType<typeof createAdminSupabase>;
type Gateway = Pick<Stripe, "invoices" | "invoiceItems">;
type Attempt = {
  id: string; customer_id: string; amount_micros: number; invoice_id: string | null; created_at: string;
};
const ref = (object: string | { id: string } | null | undefined) => typeof object === "string" ? object : object?.id;

export async function applyRenewal(db: Db, eventId: string, invoice: Stripe.Invoice) {
  const payload = {
    id: invoice.id, customer: ref(invoice.customer), billing_reason: invoice.billing_reason,
    subscription: ref(invoice.parent?.subscription_details?.subscription), period_end: invoice.period_end, status: invoice.status,
  };
  if (!payload.id || !payload.customer || !payload.subscription || !payload.period_end || payload.status !== "paid") {
    throw new Error("Incomplete paid invoice");
  }
  const stored = await db.from("stripe_webhook_events").upsert({
    event_id: eventId, event_type: "invoice.paid", payload,
  }, { onConflict: "event_id", ignoreDuplicates: true });
  if (stored.error) throw stored.error;
  const result = await db.rpc("apply_paid_renewal", { p_event: eventId });
  if (result.error) throw result.error;
}

export async function retryPendingRenewals(db: Db) {
  const { data, error } = await db.from("stripe_webhook_events").select("event_id")
    .eq("event_type","invoice.paid").is("processed_at",null).order("received_at").limit(100);
  if (error) throw error;
  let failed = 0;
  for (const row of data ?? []) {
    const result = await db.rpc("apply_paid_renewal", { p_event: row.event_id });
    if (result.error) failed++;
  }
  return failed;
}

function verifyContents(invoice: Stripe.Invoice, attempt: Attempt, cents: number) {
  const line = invoice.lines.data[0];
  if (invoice.id !== attempt.invoice_id || ref(invoice.customer) !== attempt.customer_id ||
      invoice.metadata?.attempt !== attempt.id || invoice.currency !== "usd" ||
      invoice.lines.has_more || invoice.lines.data.length !== 1 || line.metadata?.attempt !== attempt.id ||
      line.amount !== cents || line.currency !== "usd" || invoice.total !== cents || invoice.amount_due !== cents) {
    throw new Error("Overage invoice requires manual reconciliation");
  }
}

export async function settleAttempt(db: Db, gateway: Gateway, attempt: Attempt) {
  const cents = Number(attempt.amount_micros) / 10000;
  if (!Number.isSafeInteger(cents) || cents < 1) throw new Error("Invalid overage amount");
  const metadata = { type: "overage_batch", attempt: attempt.id };
  const key = (step: string) => ({ idempotencyKey: "overage-" + attempt.id + "-" + step });
  if (!attempt.invoice_id) {
    // A create response may have been lost. Never reuse an expired idempotency key for creation.
    if (Date.now() - Date.parse(attempt.created_at) > 23 * 3600_000) throw new Error("Unconfirmed Stripe draft");
    const draft = await gateway.invoices.create({
      customer: attempt.customer_id, collection_method: "charge_automatically", auto_advance: false,
      pending_invoice_items_behavior: "exclude", metadata,
    }, key("draft"));
    const bind = await db.from("overage_attempts").update({ invoice_id: draft.id })
      .eq("id", attempt.id).is("invoice_id", null).select("id").single();
    if (bind.error || !bind.data) throw new Error("Draft binding not confirmed");
    attempt.invoice_id = draft.id;
  }
  const id = attempt.invoice_id;
  let invoice = await gateway.invoices.retrieve(id);
  if (invoice.metadata?.attempt !== attempt.id || ref(invoice.customer) !== attempt.customer_id) throw new Error("Wrong draft");
  if (invoice.status === "draft" && !invoice.lines.has_more && invoice.lines.data.length === 0) {
    await gateway.invoiceItems.create({
      customer: attempt.customer_id, invoice: id, amount: cents, currency: "usd", description: "Usage overage", metadata,
    }, key("line"));
    invoice = await gateway.invoices.retrieve(id);
  }
  verifyContents(invoice, attempt, cents);
  if (invoice.status === "draft") {
    invoice = await gateway.invoices.finalizeInvoice(id, { auto_advance: false }, key("finalize"));
    verifyContents(invoice, attempt, cents);
  }
  if (invoice.status === "open") {
    invoice = await gateway.invoices.pay(id, {}, key("pay"));
    verifyContents(invoice, attempt, cents);
  }
  if (invoice.status !== "paid" || invoice.amount_paid !== cents || invoice.amount_remaining !== 0) {
    throw new Error("Overage payment not confirmed");
  }
  const result = await db.rpc("settle_overage", {
    p_attempt: attempt.id, p_invoice: id, p_customer: attempt.customer_id, p_cents: cents,
  });
  if (result.error) throw result.error;
  return result.data === true;
}

export async function collectOverages(db: Db, gateway: Gateway, days: number, minimum: number) {
  const totals = { processed: 0, charged: 0, skipped: 0, failed: 0 };
  const { data, error } = await db.from("user_billing_profiles").select("user_id")
    .gte("pending_overage_micros", Math.max(10000, minimum)).in("subscription_status", ["active", "trialing"])
    .not("stripe_customer_id","is",null).order("overage_last_billed_at", { nullsFirst: true }).limit(500);
  if (error) throw error;
  for (const row of data ?? []) {
    totals.processed++;
    try {
      const reservation = await db.rpc("reserve_overage", { p_user: row.user_id, p_days: days, p_minimum: minimum });
      if (reservation.error) throw reservation.error;
      if (reservation.data && await settleAttempt(db, gateway, reservation.data as Attempt)) totals.charged++;
      else totals.skipped++;
    } catch {
      totals.failed++;
      captureException(new Error("Overage reconciliation required"), { stage: "overage_charge" });
    }
  }
  return totals;
}
