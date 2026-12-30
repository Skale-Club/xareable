import { billingMode, canCollectOverage } from "./lib/billing-mode.js";
import { applyRenewal, collectOverages, retryPendingRenewals } from "./services/billing-settlement.js";
import Stripe from "stripe";
import { previewBase } from "./lib/preview-base.js";
import { createAdminSupabase } from "./supabase.js";
import { trackMarketingEvent } from "./integrations/marketing.js";

let _stripe: Stripe | null = null;

function getStripe(): Stripe {
  if (billingMode() === "off") throw new Error("Stripe is disabled");
  if (!_stripe) {
    if (!process.env.STRIPE_SECRET_KEY) {
      throw new Error("STRIPE_SECRET_KEY environment variable is not set");
    }

    _stripe = new Stripe(process.env.STRIPE_SECRET_KEY, {
      apiVersion: "2026-02-25.clover",
    });
  }

  return _stripe;
}

export const stripe = {
  get accounts() {
    return getStripe().accounts;
  },
  get accountLinks() {
    return getStripe().accountLinks;
  },
  get checkout() {
    return getStripe().checkout;
  },
  get customers() {
    return getStripe().customers;
  },
  get billingPortal() {
    return getStripe().billingPortal;
  },
  get subscriptions() {
    return getStripe().subscriptions;
  },
  get invoiceItems() {
    return getStripe().invoiceItems;
  },
  get invoices() {
    return getStripe().invoices;
  },
  get paymentIntents() {
    return getStripe().paymentIntents;
  },
  get transfers() {
    return getStripe().transfers;
  },
  get webhooks() {
    return getStripe().webhooks;
  },
};

function getAppUrl(): string {
  const origin = (process.env.APP_URL || "http://localhost:5000").replace(/\/+$/, "");
  const prefix = previewBase();
  return origin.endsWith(prefix) ? origin : origin + prefix;
}

type BillingModel = "credits_topup" | "subscription_overage";

function isUniqueViolation(error: unknown): boolean {
  const code = String((error as { code?: string })?.code || "");
  const message = String((error as { message?: string })?.message || "").toLowerCase();
  return code === "23505" || message.includes("duplicate key");
}

function toIsoOrNull(unixSeconds?: number | null): string | null {
  if (!unixSeconds || !Number.isFinite(unixSeconds)) {
    return null;
  }
  return new Date(unixSeconds * 1000).toISOString();
}

const billingSettingCache = new Map<string, { value: Record<string, unknown> | null; expiresAt: number }>();
const BILLING_SETTING_CACHE_TTL_MS = 60 * 1000;

async function getBillingSetting(
  key: string,
): Promise<Record<string, unknown> | null> {
  const cached = billingSettingCache.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value;
  }

  const sb = createAdminSupabase();
  const { data } = await sb
    .from("billing_settings")
    .select("setting_value")
    .eq("setting_key", key)
    .maybeSingle();

  let result: Record<string, unknown> | null = null;
  if (data?.setting_value && typeof data.setting_value === "object") {
    result = data.setting_value as Record<string, unknown>;
  }

  billingSettingCache.set(key, { value: result, expiresAt: Date.now() + BILLING_SETTING_CACHE_TTL_MS });
  return result;
}
export async function getBillingModel(): Promise<BillingModel> {
  const setting = await getBillingSetting("billing_model");
  const raw = String(setting?.value || "").trim();
  return raw === "credits_topup" ? "credits_topup" : "subscription_overage";
}

async function getDefaultPlanKey(): Promise<string> {
  const setting = await getBillingSetting("default_plan_key");
  const key = String(setting?.value || "").trim();
  return key || "core";
}

export async function getOverageBillingCadenceDays(): Promise<number> {
  const setting = await getBillingSetting("overage_billing_cadence_days");
  const value = Number(setting?.value);
  if (!Number.isFinite(value) || value < 1) {
    return 7;
  }
  return Math.floor(value);
}

export async function getOverageMinimumInvoiceMicros(): Promise<number> {
  const setting = await getBillingSetting("overage_min_invoice_micros");
  const value = Number(setting?.value);
  if (!Number.isFinite(value) || value < 0) {
    return 1_000_000;
  }
  return Math.floor(value);
}

async function getAuthUserEmail(userId: string): Promise<string | null> {
  const sb = createAdminSupabase();
  const { data, error } = await sb.auth.admin.getUserById(userId);
  if (error) {
    return null;
  }

  const email = String(data?.user?.email || "").trim().toLowerCase();
  return email || null;
}

async function reserveStripeWebhookEvent(event: Stripe.Event): Promise<boolean> {
  const sb = createAdminSupabase();
  const { error } = await sb
    .from("stripe_webhook_events")
    .insert({
      event_id: event.id,
      event_type: event.type,
      payload: event.data.object as unknown as Record<string, unknown>,
    });

  if (!error) {
    return true;
  }

  if (isUniqueViolation(error)) {
    // Return success only for completed deliveries. A worker may have stopped
    // after reserving an event. Reclaim its expired lease with a compare-and-swap.
    const prior = await sb.from("stripe_webhook_events").select("received_at, processed_at")
      .eq("event_id", event.id).single();
    if (prior.error || !prior.data) throw new Error("Event reservation unavailable");
    if (prior.data.processed_at) return false;
    if (Date.now() - Date.parse(prior.data.received_at) < 300_000) throw new Error("Delivery in progress");
    const claim = await sb.from("stripe_webhook_events").update({ received_at: new Date().toISOString() })
      .eq("event_id", event.id).eq("received_at", prior.data.received_at).is("processed_at", null).select("event_id").single();
    if (claim.error || !claim.data) throw new Error("Delivery in progress");
    return true;
  }

  throw new Error(error.message || "Failed to reserve webhook event");
}

async function markStripeWebhookProcessed(eventId: string): Promise<void> {
  const sb = createAdminSupabase();
  const { error } = await sb
    .from("stripe_webhook_events")
    .update({ processed_at: new Date().toISOString() })
    .eq("event_id", eventId);

  if (error) {
    throw new Error(error.message || "Failed to mark webhook event as processed");
  }
}

async function releaseStripeWebhookReservation(eventId: string): Promise<void> {
  const sb = createAdminSupabase();
  await sb
    .from("stripe_webhook_events")
    .delete()
    .is("processed_at", null)
    .eq("event_id", eventId);
}

async function ensureCreditCustomer(
  userId: string,
  email: string,
): Promise<string> {
  const sb = createAdminSupabase();
  const { data: credits, error: lookupError } = await sb
    .from("user_credits")
    .select("stripe_customer_id")
    .eq("user_id", userId)
    .maybeSingle();

  if (lookupError) throw lookupError;
  if (credits?.stripe_customer_id) {
    return credits.stripe_customer_id;
  }

  const customer = await stripe.customers.create({
    email: email || undefined,
    metadata: { userId },
  }, { idempotencyKey: "customer-credits-" + userId });

  const { error } = await sb
    .from("user_credits")
    .upsert(
      {
        user_id: userId,
        stripe_customer_id: customer.id,
      },
      { onConflict: "user_id" },
    );

  if (error) throw error;
  return customer.id;
}

async function ensureBillingCustomer(
  userId: string,
  email: string,
): Promise<string> {
  const sb = createAdminSupabase();
  const { data: profile, error: lookupError } = await sb
    .from("user_billing_profiles")
    .select("stripe_customer_id")
    .eq("user_id", userId)
    .maybeSingle();

  if (lookupError) throw lookupError;
  if (profile?.stripe_customer_id) {
    return profile.stripe_customer_id;
  }

  const customer = await stripe.customers.create({
    email: email || undefined,
    metadata: { userId },
  }, { idempotencyKey: "customer-profile-" + userId });

  const { error } = await sb
    .from("user_billing_profiles")
    .upsert(
      {
        user_id: userId,
        stripe_customer_id: customer.id,
      },
      { onConflict: "user_id" },
    );

  if (error) throw error;
  return customer.id;
}

async function getPlanByKey(planKey: string) {
  const sb = createAdminSupabase();
  const { data: plan } = await sb
    .from("billing_plans")
    .select("*")
    .eq("plan_key", planKey)
    .eq("active", true)
    .maybeSingle();

  return plan;
}

async function storeDefaultPaymentMethod(
  userId: string,
  paymentIntentId: string | null | undefined,
) {
  if (!paymentIntentId) {
    return;
  }

  const intent = await stripe.paymentIntents.retrieve(paymentIntentId);
  const paymentMethodId =
    typeof intent.payment_method === "string"
      ? intent.payment_method
      : intent.payment_method?.id;

  if (!paymentMethodId) {
    return;
  }

  const sb = createAdminSupabase();
  const { error } = await sb
    .from("user_credits")
    .update({
      stripe_default_payment_method_id: paymentMethodId,
    })
    .eq("user_id", userId);
  if (error) throw error;
}

async function applyCreditPurchase(
  userId: string,
  creditsMicros: number,
  paymentIntentId: string,
  description: string,
  metadata: Record<string, unknown>,
): Promise<void> {
  const sb = createAdminSupabase();

  const { error } = await sb.rpc("apply_credit_purchase_tx", {
    p_user_id: userId,
    p_credits_micros: creditsMicros,
    p_payment_intent_id: paymentIntentId,
    p_description: description,
    p_metadata: metadata,
  });

  if (error) {
    console.error("RPC Error in applyCreditPurchase:", error);
    throw new Error(`Failed to apply credit purchase: ${error.message}`);
  }
}

export async function createCreditCheckoutSession(
  userId: string,
  email: string,
  amountMicros: number,
): Promise<string> {
  const customerId = await ensureCreditCustomer(userId, email);
  const unitAmount = Math.max(Math.round(amountMicros / 10_000), 50);
  const dollars = (amountMicros / 1_000_000).toFixed(2);

  const session = await stripe.checkout.sessions.create({
    mode: "payment",
    customer: customerId,
    payment_method_types: ["card"],
    line_items: [
      {
        price_data: {
          currency: "usd",
          product_data: {
            name: "Credits",
            description: `$${dollars} credit top-up`,
          },
          unit_amount: unitAmount,
        },
        quantity: 1,
      },
    ],
    payment_intent_data: {
      setup_future_usage: "off_session",
      metadata: {
        userId,
        creditsMicros: String(amountMicros),
        type: "credit_purchase",
      },
    },
    success_url: `${getAppUrl()}/billing?success=1&session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${getAppUrl()}/billing?canceled=1`,
    metadata: {
      userId,
      creditsMicros: String(amountMicros),
      type: "credit_purchase",
    },
  });

  return session.url!;
}

export async function createSubscriptionCheckoutSession(
  userId: string,
  email: string,
  requestedPlanKey?: string | null,
): Promise<string> {
  const requestedKey = (requestedPlanKey || "").trim() || await getDefaultPlanKey();
  const planKey = requestedKey.toLowerCase() === "free" ? "core" : requestedKey;
  const plan = await getPlanByKey(planKey);

  if (!plan) {
    throw new Error(`Billing plan '${planKey}' is not configured or inactive`);
  }
  if (String(plan.plan_key || "").toLowerCase() === "free" || Number(plan.base_price_micros || 0) <= 0) {
    throw new Error("Free plan cannot be purchased through subscription checkout");
  }
  if (!plan.stripe_price_id) {
    throw new Error(`Billing plan '${planKey}' is missing stripe_price_id`);
  }

  const customerId = await ensureBillingCustomer(userId, email);
  const session = await stripe.checkout.sessions.create({
    mode: "subscription",
    customer: customerId,
    line_items: [
      {
        price: String(plan.stripe_price_id),
        quantity: 1,
      },
    ],
    metadata: {
      type: "plan_subscription",
      userId,
      planKey: String(plan.plan_key || planKey),
    },
    subscription_data: {
      metadata: {
        type: "plan_subscription",
        userId,
        planKey: String(plan.plan_key || planKey),
      },
    },
    success_url: `${getAppUrl()}/billing?success=1&session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${getAppUrl()}/billing?canceled=1`,
  });

  return session.url!;
}

export async function createBillingPortalSession(userId: string): Promise<string> {
  const sb = createAdminSupabase();
  const { data: profile } = await sb
    .from("user_billing_profiles")
    .select("stripe_customer_id")
    .eq("user_id", userId)
    .maybeSingle();

  if (!profile?.stripe_customer_id) {
    throw new Error("No Stripe customer found for this account");
  }

  const session = await stripe.billingPortal.sessions.create({
    customer: profile.stripe_customer_id,
    return_url: `${getAppUrl()}/billing`,
  });

  return session.url;
}

async function syncStripeSubscription(
  subscription: Stripe.Subscription,
): Promise<void> {
  const metadata = subscription.metadata || {};
  const userId = String(metadata.userId || "").trim();
  const planKeyFromMeta = String(metadata.planKey || "").trim();
  const customerId =
    typeof subscription.customer === "string"
      ? subscription.customer
      : subscription.customer?.id;

  if (!userId || !customerId) {
    throw new Error("Missing subscription mapping");
  }

  const sb = createAdminSupabase();
  let plan = planKeyFromMeta ? await getPlanByKey(planKeyFromMeta) : null;

  if (!plan) {
    const firstItemPriceId = subscription.items.data[0]?.price?.id;
    if (firstItemPriceId) {
      const { data } = await sb
        .from("billing_plans")
        .select("*")
        .eq("stripe_price_id", firstItemPriceId)
        .maybeSingle();
      plan = data || null;
    }
  }

  if (!plan) throw new Error("Missing subscription plan");
  const { error } = await sb
    .from("user_billing_profiles")
    .upsert(
      {
        user_id: userId,
        billing_plan_id: plan?.id ?? null,
        stripe_customer_id: customerId,
        stripe_subscription_id: subscription.id,
        subscription_status: subscription.status,
        current_period_start: toIsoOrNull(
          subscription.items.data[0]?.current_period_start ?? subscription.start_date,
        ),
        current_period_end: toIsoOrNull(subscription.items.data[0]?.current_period_end ?? null),
      },
      { onConflict: "user_id" },
    );
  if (error) throw error;
}

export async function runOverageBillingBatch() {
  const empty = { processed: 0, charged: 0, skipped: 0, failed: 0 };
  if (billingMode() === "off") return empty;
  const sb = createAdminSupabase();
  const failed = await retryPendingRenewals(sb);
  if (!canCollectOverage()) return { ...empty, failed };
  const result = await collectOverages(sb, stripe, await getOverageBillingCadenceDays(), await getOverageMinimumInvoiceMicros());
  return { ...result, failed: result.failed + failed };
}

export async function chargeAutoRecharge(userId: string, claimedAt?: string | null): Promise<boolean> {
  if (billingMode() === "off") return false;
  const sb = createAdminSupabase();
  const { data: credits } = await sb
    .from("user_credits")
    .select("auto_recharge_amount_micros, stripe_customer_id, stripe_default_payment_method_id")
    .eq("user_id", userId)
    .maybeSingle();

  if (!credits?.stripe_customer_id || !credits?.stripe_default_payment_method_id) {
    return false;
  }

  const creditsMicros = credits.auto_recharge_amount_micros ?? 0;
  if (creditsMicros <= 0) {
    return false;
  }

  // Deterministic per-claim idempotency key: claimedAt comes from the
  // claim_auto_recharge() atomic UPDATE (see
  // supabase/migrations/20260821000200_auto_recharge_atomic_claim.sql), so
  // it's unique per successful claim window. Stripe will dedupe a retried
  // request for the same claim instead of creating a second PaymentIntent.
  const idempotencyKey = `auto_recharge_${userId}_${claimedAt ?? "nokey"}`;

  const paymentIntent = await stripe.paymentIntents.create(
    {
      amount: Math.max(Math.round(creditsMicros / 10_000), 50),
      currency: "usd",
      customer: credits.stripe_customer_id,
      payment_method: credits.stripe_default_payment_method_id,
      confirm: true,
      off_session: true,
      metadata: {
        userId,
        creditsMicros: String(creditsMicros),
        type: "auto_recharge",
      },
    },
    { idempotencyKey },
  );

  if (paymentIntent.status !== "succeeded") {
    return false;
  }

  await applyCreditPurchase(
    userId,
    creditsMicros,
    paymentIntent.id,
    "Automatic credit recharge",
    { auto_recharge: true },
  );

  return true;
}

export {
  createStripeConnectAccount,
  createStripeConnectLoginLink,
  syncAffiliateStripeStatus,
  processAffiliatePayoutIfEligible,
} from "./services/stripe-connect.service.js";

export async function handleStripeWebhook(event: Stripe.Event): Promise<void> {
  const mode = billingMode();
  if (mode === "off" || event.livemode !== (mode === "live")) throw new Error("Stripe mode mismatch");
  if (event.type === "invoice.paid") {
    const invoice = event.data.object;
    if (invoice.billing_reason === "subscription_create" || invoice.billing_reason === "subscription_cycle") {
      await applyRenewal(createAdminSupabase(), event.id, invoice);
    }
    return;
  }
  const reserved = await reserveStripeWebhookEvent(event);
  if (!reserved) {
    return;
  }

  try {
    switch (event.type) {
      case "checkout.session.completed": {
        const session = event.data.object as Stripe.Checkout.Session;
        if (session.mode === "subscription") {
          const metadata = session.metadata || {};
          const userId = String(metadata.userId || "").trim();
          const subscriptionId =
            typeof session.subscription === "string"
              ? session.subscription
              : session.subscription?.id;

          if (userId && subscriptionId) {
            const subscription = await stripe.subscriptions.retrieve(subscriptionId);
            await syncStripeSubscription(subscription);
          }
          break;
        }

        if (session.payment_status !== "paid") {
          break;
        }

        const metadata = session.metadata || {};
        if (metadata.type !== "credit_purchase" || !metadata.userId || !metadata.creditsMicros) {
          break;
        }

        const userId = metadata.userId;
        const creditsMicros = Number(metadata.creditsMicros);

        if (!Number.isSafeInteger(creditsMicros) || creditsMicros <= 0 || session.currency !== "usd" ||
            session.amount_total !== Math.max(50, Math.round(creditsMicros / 10000)) || typeof session.payment_intent !== "string") {
          throw new Error("Credit purchase mismatch");
        }

        await applyCreditPurchase(
          userId,
          creditsMicros,
          String(session.payment_intent),
          "Stripe credit purchase",
          {
            stripe_checkout_session_id: session.id,
          },
        );
        await storeDefaultPaymentMethod(userId, String(session.payment_intent));

        // Track Purchase event for Facebook Conversions API
        const userEmail = await getAuthUserEmail(userId);

        const purchaseValue = creditsMicros / 1_000_000; // Convert micros to dollars
        void trackMarketingEvent({
          event_name: "Purchase",
          event_key: `purchase:${session.payment_intent || session.id}`,
          event_source: "stripe",
          user_id: userId,
          email: userEmail,
          event_payload: {
            type: "credit_purchase",
            credits_micros: creditsMicros,
            stripe_session_id: session.id,
          },
          value: purchaseValue,
          currency: "USD",
        }).catch((err) => {
          console.error("Failed to track Purchase event:", err);
        });
        break;
      }

      case "payment_intent.succeeded": {
        const intent = event.data.object as Stripe.PaymentIntent;
        const metadata = intent.metadata || {};
        if ((metadata.type !== "auto_recharge" && metadata.type !== "credit_purchase") || !metadata.userId || !metadata.creditsMicros) {
          break;
        }

        if (metadata.type === "auto_recharge") {
          const creditsMicros = Number(metadata.creditsMicros);
          if (Number.isFinite(creditsMicros) && creditsMicros > 0) {
            await applyCreditPurchase(
              metadata.userId,
              creditsMicros,
              intent.id,
              "Automatic credit recharge",
              { auto_recharge: true },
            );

            // Track Purchase event for auto-recharge
            const userEmail = await getAuthUserEmail(metadata.userId);

            const purchaseValue = creditsMicros / 1_000_000;
            void trackMarketingEvent({
              event_name: "Purchase",
              event_key: `purchase:${intent.id}`,
              event_source: "stripe",
              user_id: metadata.userId,
              email: userEmail,
              event_payload: {
                type: "auto_recharge",
                credits_micros: creditsMicros,
                stripe_payment_intent_id: intent.id,
              },
              value: purchaseValue,
              currency: "USD",
            }).catch((err) => {
              console.error("Failed to track Purchase event (auto-recharge):", err);
            });
          }
        }

        await storeDefaultPaymentMethod(metadata.userId, intent.id);
        break;
      }

      case "customer.subscription.updated":
      case "customer.subscription.created": {
        const subscription = event.data.object as Stripe.Subscription;
        await syncStripeSubscription(subscription);
        break;
      }

      case "customer.subscription.deleted": {
        const subscription = event.data.object as Stripe.Subscription;
        const customerId =
          typeof subscription.customer === "string"
            ? subscription.customer
            : subscription.customer?.id;
        if (!customerId) {
          break;
        }

        const sb = createAdminSupabase();
        const { error } = await sb
          .from("user_billing_profiles")
          .update({
            subscription_status: "canceled",
            current_period_end: toIsoOrNull((subscription as any).current_period_end ?? null),
          })
          .eq("stripe_customer_id", customerId).eq("stripe_subscription_id", subscription.id);
        if (error) throw error;
        break;
      }

      default:
        break;
    }

    await markStripeWebhookProcessed(event.id);
  } catch (error) {
    await releaseStripeWebhookReservation(event.id);
    throw error;
  }
}
