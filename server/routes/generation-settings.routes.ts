import { Router, type Request, type RequestHandler, type Response } from "express";
import { updateGenerationProviderSettingsSchema } from "../../shared/schema.js";
import { requireAuth, type AuthenticatedRequest } from "../middleware/auth.middleware.js";
import {
    deleteGenerationSettings,
    GenerationSettingsError,
    readGenerationSettings,
    updateGenerationSettings,
} from "../services/generation-settings.service.js";

const router = Router();
const path = "/api/settings/generation-provider";
const authenticate: RequestHandler = (req, res, next) => requireAuth(req as AuthenticatedRequest, res, next);

function sendSettingsError(res: Response, error: unknown) {
    if (error instanceof GenerationSettingsError) {
        res.status(error.status).json({ message: error.message });
        return;
    }
    res.status(503).json({ message: "AI generation settings are temporarily unavailable." });
}

router.get(path, authenticate, async (req: Request, res: Response) => {
    try {
        res.set("Cache-Control", "no-store").json(await readGenerationSettings((req as AuthenticatedRequest).user.id));
    } catch (error) {
        sendSettingsError(res, error);
    }
});

router.put(path, authenticate, async (req: Request, res: Response) => {
    const parsed = updateGenerationProviderSettingsSchema.safeParse(req.body);
    if (!parsed.success) {
        res.status(400).json({ message: parsed.error.issues[0]?.message || "Invalid generation settings." });
        return;
    }
    try {
        const settings = await updateGenerationSettings((req as AuthenticatedRequest).user.id, parsed.data);
        res.set("Cache-Control", "no-store").json(settings);
    } catch (error) {
        sendSettingsError(res, error);
    }
});

router.delete(path, authenticate, async (req: Request, res: Response) => {
    try {
        res.set("Cache-Control", "no-store").json(await deleteGenerationSettings((req as AuthenticatedRequest).user.id));
    } catch (error) {
        sendSettingsError(res, error);
    }
});

export default router;
