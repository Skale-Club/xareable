// Provisioned credentials alone must never open checkout or trigger collection.
export function billingMode(env = process.env): "off" | "test" | "live" {
  if (!env.STRIPE_WEBHOOK_SECRET?.trim()) return "off";
  const key = env.STRIPE_SECRET_KEY ?? "";
  if (env.XAREABLE_STRIPE_MODE === "test" && env.NODE_ENV !== "production" && key.startsWith("sk_test_")) return "test";
  if (env.XAREABLE_STRIPE_MODE === "live" && env.NODE_ENV === "production" && key.startsWith("sk_live_")) return "live";
  return "off";
}

export function canCollectOverage() {
  return billingMode() !== "off" && process.env.XAREABLE_COLLECT_OVERAGE === "true";
}
