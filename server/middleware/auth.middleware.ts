import { Request, Response, NextFunction } from "express";
import { createServerSupabase, createAdminSupabase } from "../supabase.js";
import type { User } from "@supabase/supabase-js";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Profile } from "../../shared/schema.js";

/**
 * Extended Request interface with authentication data
 */
export interface AuthenticatedRequest extends Request {
    user: User;
    supabase: SupabaseClient;
    profile: Profile;
}

export interface AuthResult {
    success: true;
    user: User;
    supabase: SupabaseClient;
    profile: Profile;
}

export interface AuthError {
    success: false;
    statusCode: number;
    message: string;
}

/**
 * Extracts and validates the Bearer token from request headers
 */
export function extractToken(req: Request): string | null {
    const authHeader = req.headers.authorization;
    if (!authHeader) return null;
    if (!authHeader.startsWith("Bearer ")) return null;
    return authHeader.slice(7);
}

/**
 * Authenticates a user via Bearer token and fetches their profile
 * Returns either a successful auth result or an error response object
 */
export async function authenticateUser(
    req: AuthenticatedRequest
): Promise<AuthResult | AuthError> {
    const token = extractToken(req);

    if (!token) {
        return {
            success: false,
            statusCode: 401,
            message: "Authentication required",
        };
    }

    const supabase = createServerSupabase(token);
    const { data: { user }, error: authError } = await supabase.auth.getUser(token);

    if (authError || !user) {
        return {
            success: false,
            statusCode: 401,
            message: "Invalid authentication",
        };
    }

    // Use admin client for profile fetch — bypasses RLS, more reliable.
    // User identity is already verified by getUser(token) above.
    const adminSb = createAdminSupabase();
    let { data: profile } = await adminSb
        .from("profiles")
        .select("*")
        .eq("id", user.id)
        .maybeSingle();

    // If profile doesn't exist (e.g. trigger failed on signup), create it
    if (!profile) {
        const { data: created } = await adminSb
            .from("profiles")
            .upsert(
                { id: user.id, is_admin: false, email: user.email || "" },
                { onConflict: "id" },
            )
            .select("*")
            .single();
        profile = created;
    }

    if (!profile) {
        return {
            success: false,
            statusCode: 500,
            message: "Failed to fetch user profile",
        };
    }

    return {
        success: true,
        user,
        supabase,
        profile,
    };
}

/**
 * Express middleware that requires authentication
 * Attaches user, supabase client, and profile to the request object
 */
export async function requireAuth(
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction
): Promise<void> {
    const result = await authenticateUser(req);

    if (!result.success) {
        res.status(result.statusCode).json({ message: result.message });
        return;
    }

    // Attach auth data to request for use in route handlers
    (req as any).user = result.user;
    (req as any).supabase = result.supabase;
    (req as any).profile = result.profile;

    next();
}

/**
 * Express middleware that requires admin privileges
 * Must be used after requireAuth middleware
 */
export async function requireAdmin(
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction
): Promise<void> {
    const token = extractToken(req);

    if (!token) {
        res.status(401).json({ message: "Authentication required" });
        return;
    }

    const supabase = createServerSupabase(token);
    const { data: { user }, error: authError } = await supabase.auth.getUser(token);

    if (authError || !user) {
        res.status(401).json({ message: "Invalid authentication" });
        return;
    }

    const adminSb = createAdminSupabase();
    const { data: profile } = await adminSb
        .from("profiles")
        .select("*")
        .eq("id", user.id)
        .maybeSingle();

    if (!profile?.is_admin) {
        res.status(403).json({ message: "Admin access required" });
        return;
    }

    // Attach for use in route handlers
    (req as any).user = user;
    (req as any).supabase = supabase;
    (req as any).profile = profile;

    next();
}

/**
 * Admin guard for inline use in route handlers
 * Returns { userId: string } on success, or sends error response and returns null
 */
export async function requireAdminGuard(
    req: Request,
    res: Response
): Promise<{ userId: string } | null> {
    const authHeader = req.headers.authorization;
    const token = authHeader?.startsWith("Bearer ") ? authHeader.slice(7) : undefined;

    if (!token) {
        res.status(401).json({ message: "Authentication required" });
        return null;
    }

    const supabase = createServerSupabase(token);
    const { data: { user }, error } = await supabase.auth.getUser(token);

    if (error || !user) {
        res.status(401).json({ message: "Invalid authentication" });
        return null;
    }

    const { data: profile } = await supabase
        .from("profiles")
        .select("is_admin")
        .eq("id", user.id)
        .single();

    if (!profile?.is_admin) {
        res.status(403).json({ message: "Admin access required" });
        return null;
    }

    return { userId: user.id };
}

/**
 * Helper to check if user uses their OWN per-profile API key (Phase 12.3).
 *
 * Tier model (key resolution):
 *   - Affiliate → uses own profile.api_key / profile.openai_api_key
 *     (their business, their costs, their own API account)
 *   - Admin / Regular / Business → all share the platform key from
 *     platform_settings (managed by admin in /admin → Platform API Keys)
 *
 * NOTE: This function returns TRUE only for affiliates. Admin users now
 * share the platform key with regular/business users. Credit-charge bypass
 * for admin still applies but is handled separately in quota.ts.
 */
export function usesOwnApiKey(profile: { is_admin?: boolean; is_affiliate?: boolean } | null): boolean {
    return profile?.is_affiliate === true;
}

/**
 * Resolve a platform-default API key from platform_settings (Phase 12.2).
 * Replaces the previous env-var fallback so admins can manage keys from
 * the admin panel without redeploying.
 */
async function getPlatformDefaultApiKey(settingKey: "gemini_api_key" | "openai_api_key"): Promise<string> {
    const { getPlatformSetting } = await import("../services/app-settings.service.js");
    const v = await getPlatformSetting(settingKey);
    return v && v.trim().length > 0 ? v.trim() : "";
}

/**
 * Helper to get the appropriate Gemini API key for a user.
 * - Admin / affiliate: their own profiles.api_key
 * - Regular users: platform_settings.gemini_api_key (managed from admin panel)
 */
export async function getGeminiApiKey(
    profile: { api_key?: string | null; is_admin?: boolean; is_affiliate?: boolean } | null
): Promise<{ key: string; error?: string }> {
    const ownKey = usesOwnApiKey(profile);

    if (ownKey) {
        if (!profile?.api_key) {
            return {
                key: "",
                error: "Affiliate accounts must configure their own Gemini API key in Settings before generating.",
            };
        }
        return { key: profile.api_key };
    }

    const platformKey = await getPlatformDefaultApiKey("gemini_api_key");
    if (!platformKey) {
        return {
            key: "",
            error: "Gemini API key not configured. Ask the platform admin to set it in /admin → API Keys.",
        };
    }
    return { key: platformKey };
}

/**
 * Resolve the OpenAI API key for a user (Phase 12 — PROV-06).
 * - Admin / affiliate: their own profiles.openai_api_key
 * - Regular users: platform_settings.openai_api_key (managed from admin panel)
 */
export async function getOpenAIApiKey(
    profile: { openai_api_key?: string | null; is_admin?: boolean; is_affiliate?: boolean } | null
): Promise<{ key: string; error?: string }> {
    const { getSelectedOpenAIKey } = await import("../services/generation-settings.service.js");
    const selectedOpenAIKey = getSelectedOpenAIKey();
    if (selectedOpenAIKey) return { key: selectedOpenAIKey };
    const ownKey = usesOwnApiKey(profile);

    if (ownKey) {
        if (!profile?.openai_api_key) {
            return {
                key: "",
                error: "Affiliate accounts must configure their own OpenAI API key in Settings before generating.",
            };
        }
        return { key: profile.openai_api_key };
    }

    const platformKey = await getPlatformDefaultApiKey("openai_api_key");
    if (!platformKey) {
        return {
            key: "",
            error: "OpenAI API key not configured. Ask the platform admin to set it in /admin → API Keys.",
        };
    }
    return { key: platformKey };
}

/**
 * Resolve the OpenRouter API key for a user (Phase 21.1 — GATE-06).
 * - Affiliate: their own profiles.openrouter_api_key. This is a SEPARATE
 *   OpenRouter account (their own signup, their own credit balance) — NOT
 *   OpenRouter's own "BYOK" provider-credential feature, and NOT a sub-key
 *   minted via the Provisioning API. Whichever account owns the key that
 *   authenticates the HTTP call is the account OpenRouter bills, by
 *   construction — that is the entire billing-isolation mechanism.
 * - Admin / regular / business: the platform's OPENROUTER_API_KEY env var.
 *   Deliberate divergence from getGeminiApiKey/getOpenAIApiKey, which read
 *   platform_settings rows: Phase 21 made the platform OpenRouter key a
 *   Zod-validated env var (server/config/index.ts) and all gateway call
 *   sites already read config.OPENROUTER_API_KEY. Introducing a second
 *   source of truth here would create a DB row nothing ever reads.
 *
 * This does NOT replace getGeminiApiKey: video generation/editing is a
 * GATE-08-frozen direct-Google path and still resolves a Gemini key.
 */
export async function getOpenRouterApiKey(
    profile: { openrouter_api_key?: string | null; is_admin?: boolean; is_affiliate?: boolean } | null
): Promise<{ key: string; error?: string }> {
    const ownKey = usesOwnApiKey(profile);

    if (ownKey) {
        if (!profile?.openrouter_api_key) {
            return {
                key: "",
                error: "Affiliate accounts must configure their own OpenRouter API key in Settings before generating.",
            };
        }
        return { key: profile.openrouter_api_key };
    }

    const { config } = await import("../config/index.js");
    if (!config.OPENROUTER_API_KEY) {
        return {
            key: "",
            error: "OpenRouter API key not configured. Ask the platform admin to set OPENROUTER_API_KEY.",
        };
    }
    return { key: config.OPENROUTER_API_KEY };
}

/**
 * Pick the API key handed to ImageProvider.generate()/edit() for a resolved
 * provider (Phase 21.1 — GATE-06). Pure, no I/O, unit-tested by
 * scripts/test-affiliate-key-resolution.ts.
 *
 * Guards 21.1-RESEARCH.md Pitfall 3: fixing OpenRouterImageProvider to prefer
 * input.apiKey is NOT enough — if the route still passes geminiApiKey (which
 * may be "" for an affiliate who only configured an OpenRouter key), the
 * provider falls back to the PLATFORM key and the cost leak silently returns.
 * All 5 image call sites must route through this.
 *
 * "openai" is a dead-but-retained branch (GATE-04 retired the gemini/openai
 * toggle; OpenAIImageProvider deletion is deferred to Phase 26).
 */
export function selectImageApiKey(params: {
    providerName: "gemini" | "openai" | "openrouter";
    geminiApiKey: string;
    openRouterApiKey: string;
    openaiApiKey?: string;
}): string {
    switch (params.providerName) {
        case "openrouter":
            return params.openRouterApiKey;
        case "openai":
            return params.openaiApiKey ?? "";
        case "gemini":
        default:
            return params.geminiApiKey;
    }
}
