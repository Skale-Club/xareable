import { billingMode } from "../lib/billing-mode.js";
/**
 * Stripe Routes - webhook endpoint
 */

import { Router, Request, Response } from "express";
import { stripe, handleStripeWebhook } from "../stripe.js";

const router = Router();

/**
 * POST /api/stripe/webhook
 * Verifies Stripe signature and dispatches webhook event
 */
router.post("/api/stripe/webhook", async (req: Request, res: Response): Promise<void> => {
    const sig = req.headers["stripe-signature"] as string;
    const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;

    if (!webhookSecret?.trim() || !sig || billingMode() === "off") {
        res.status(400).json({ message: "Invalid signature" });
        return;
    }

    if (!Buffer.isBuffer((req as any).rawBody)) {
        res.status(400).json({ message: "Invalid signature" });
        return;
    }

    let event;
    try {
        event = stripe.webhooks.constructEvent(
            (req as any).rawBody,
            sig,
            webhookSecret,
        );
        if (event.livemode !== (billingMode() === "live")) throw new Error("Mode mismatch");
    } catch {
        res.status(400).json({ message: "Invalid signature" });
        return;
    }

    try {
        await handleStripeWebhook(event);
    } catch {
        console.error("Stripe event processing failed", event.id);
        res.status(500).json({ message: "Webhook processing failed" });
        return;
    }

    res.json({ received: true });
});

export default router;
