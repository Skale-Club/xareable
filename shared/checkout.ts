import { z } from "zod";

export const checkoutRequest = z.object({ sessionId: z.string().max(255).regex(/^cs_(test|live)_[a-zA-Z0-9]+$/) });
export const checkoutResponse = z.object({ status: z.enum(["pending", "confirmed", "expired"]) });

/** A completed checkout can precede the webhook that applies the purchase. */
export function checkoutStatus(session: {
  metadata: Record<string, string> | null;
  mode: string; status: string | null; payment_status: string;
}, owner: string, applied: boolean) {
  if (session.metadata?.userId !== owner) return null;
  const subscription = session.mode === "subscription" && session.metadata.type === "plan_subscription";
  const purchase = session.mode === "payment" && session.metadata.type === "credit_purchase";
  if (!subscription && !purchase) return null;
  if (session.status === "expired") return "expired";
  const settled = session.payment_status === "paid" || (subscription && session.payment_status === "no_payment_required");
  return settled && session.status === "complete" && applied ? "confirmed" : "pending";
}
