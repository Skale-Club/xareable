/**
 * Config Routes - Public configuration endpoints
 * Handles app configuration and settings retrieval
 */

import { Router, Response } from "express";
import { config } from "../config/index.js";
import { privateRestEnabled } from "../lib/private-rest.js";
import { browserSupabaseUrl } from "../lib/local-dev-stack.js";
import { firebaseConfig, identityEnabled } from "../lib/identity.js";

const router = Router();

/**
 * GET /api/config
 * Returns public Supabase configuration for client-side initialization. `firebase` is present only
 * when people sign in through Google Identity Platform.
 */
router.get("/api/config", (_, res: Response) => {
    res.json({
        supabaseUrl: privateRestEnabled() ? "/" : browserSupabaseUrl(config.SUPABASE_URL),
        supabaseAnonKey: config.SUPABASE_ANON_KEY,
        firebase: identityEnabled() ? firebaseConfig() : undefined,
    });
});

export default router;
