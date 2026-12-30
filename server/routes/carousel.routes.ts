import { claimGeneration, settleGeneration } from "../services/generation-jobs.js";
/**
 * Carousel Routes - Multi-slide carousel generation + per-slide editing
 * Handles SSE-streamed carousel generation via Gemini AI with per-slide progress events.
 * Also handles POST /api/carousel/slide/edit for editing individual carousel slides.
 */

import type { AuthResult } from "../middleware/auth.middleware.js";
import { getSelectedOpenAIKey, withGenerationProvider } from "../services/generation-settings.service.js";
import { Router, Request, Response } from "express";
import { randomUUID } from "crypto";
import { createServerSupabase, createAdminSupabase } from "../supabase.js";
import { carouselRequestSchema, editSlideRequestSchema, type CarouselRequest } from "../../shared/schema.js";
import {
    authenticateUser,
    AuthenticatedRequest,
    getGeminiApiKey,
    getOpenAIApiKey,
    getOpenRouterApiKey,
    selectImageApiKey,
    usesOwnApiKey,
} from "../middleware/auth.middleware.js";
import { aiRateLimit, DEFAULT_AI_LIMITS } from "../middleware/rate-limit.middleware.js";
import { getActiveImageProvider } from "../services/image-provider.js";
import {
    generateCarousel,
    CarouselFullFailureError,
    CarouselAbortedError,
    CarouselTextPlanError,
    CarouselInvalidAspectError,
    type CarouselProgressEvent,
} from "../services/carousel-generation.service.js";
import { getStyleCatalogPayload } from "./style-catalog.routes.js";
import { prepareUsageEvent, checkCredits, deductCredits, recordUsageEvent, canUseQuickRemake, incrementQuickRemakeCount } from "../quota.js";
import { initSSE } from "../lib/sse.js";
import { putObject } from "../lib/r2.js";
import { downloadImageAsBase64, formatBrandColors, LANGUAGE_NAMES } from "../services/prompt-builder.service.js";
import { processImageWithThumbnail, formatBytes, applyLogoOverlay } from "../services/image-optimization.service.js";
import { trackMarketingEvent } from "../integrations/marketing.js";
import { getSiteOrigin, getRequestIp } from "../services/app-settings.service.js";
import { config } from "../config/index.js";
// Phase 25 (CRSL2-02) — typography-aware slide edit (see the helper block below).
import { cropToExactAspectRatio } from "../services/image-crop.service.js";
import { compositeTypography, resolveTypographyTreatment } from "../services/typography-compositor.service.js";
import { DEFAULT_LAYOUT_ARCHETYPE_ID, LAYOUT_ARCHETYPE_IDS, type LayoutArchetypeId } from "../services/planning-schema.service.js";
import { resolveEditTextBlocks } from "./edit.routes.js";
import type { TypographyMeta, GenerationParams } from "../../shared/schema.js";

// Configurable on long-running hosts; 280s default mirrors the old Vercel kill
// window. The carousel abort fires 20s earlier to leave room for the service to
// persist partial slides + the route to bill before the stream dies.
const GENERATION_SAFETY_TIMEOUT_MS = config.GENERATION_SAFETY_TIMEOUT_MS ?? 280_000;
const CAROUSEL_SAFETY_TIMEOUT_MS = Math.max(60_000, GENERATION_SAFETY_TIMEOUT_MS - 20_000);

// ══════════════════════════════════════════════════════════════════════════
// Phase 25 (CRSL2-02) — typography-aware slide edit.
//
// Mirrors Phase 23's edit.routes.ts helpers 1:1 for carousel slides. 25-CONTEXT.md
// locks this as in-scope for THIS phase: once slides carry composited text
// (25-12), an edit endpoint that still edits the flattened slide re-creates the
// exact double-rendered/ghosted-text bug Phase 23 fixed for single images.
// Pure and side-effect-free so scripts/test-slide-edit-resolution.ts can pin
// the decision matrix with no network.
// ══════════════════════════════════════════════════════════════════════════

export interface SlideEditTarget {
    url: string;
    isBaseImage: boolean; // true -> re-composite after edit; false -> LEGACY flattened path
    priorTypographyMeta: TypographyMeta | null;
}

/**
 * Phase 25 (CRSL2-02). Resolve what the AI actually edits for a carousel slide.
 * Preference order: latest slide-version's base image -> slide's own base image
 * -> LEGACY (base_image_url IS NULL) latest slide-version's flattened image ->
 * slide's flattened image. The LEGACY path reproduces this endpoint's
 * pre-Phase-25 behavior exactly: edit the already-composited slide, do NOT
 * re-run the compositor (that would draw text a second time over existing,
 * already-burned-in text).
 */
export function resolveSlideEditTarget(
    slide: { image_url: string | null; base_image_url?: string | null; typography_meta?: TypographyMeta | null },
    latestVersion: { image_url?: string | null; base_image_url?: string | null; typography_meta?: TypographyMeta | null } | undefined,
): SlideEditTarget | null {
    if (latestVersion?.base_image_url) {
        return {
            url: latestVersion.base_image_url,
            isBaseImage: true,
            priorTypographyMeta: latestVersion.typography_meta ?? slide.typography_meta ?? null,
        };
    }
    if (slide.base_image_url) {
        return {
            url: slide.base_image_url,
            isBaseImage: true,
            priorTypographyMeta: slide.typography_meta ?? null,
        };
    }
    // LEGACY (base_image_url IS NULL): no base image was ever persisted for
    // this slide, so there is nothing to re-composite over. Fall back to the
    // flattened image exactly as this endpoint behaved before Phase 25.
    if (latestVersion?.image_url) {
        return { url: latestVersion.image_url, isBaseImage: false, priorTypographyMeta: null };
    }
    if (slide.image_url) {
        return { url: slide.image_url, isBaseImage: false, priorTypographyMeta: null };
    }
    return null;
}

/** Carousels accept exactly two ratios (carouselRequestSchema). Anything else —
 *  including a stale 1200:628 pre-fill leaking in from the single-image remake UI —
 *  is discarded rather than forwarded to cropToExactAspectRatio, which would
 *  reshape one slide out of an otherwise uniform set. */
export const CAROUSEL_EDIT_ASPECT_RATIOS = ["1:1", "4:5"] as const;
export type CarouselEditAspectRatio = typeof CAROUSEL_EDIT_ASPECT_RATIOS[number];

/**
 * Phase 25 (CRSL2-02). Effective aspect ratio for a slide edit, in priority
 * order: the client's explicit edit_context.aspect_ratio -> the parent post's
 * persisted generation_params.aspect_ratio -> the carousel default "1:1".
 * Deliberately NO ai_prompt_used regex fallback here — edit.routes.ts's
 * recoverVideoAspectRatioFromPrompt exists only for LEGACY VIDEO posts, and
 * carousels have no video path.
 */
export function resolveSlideEditAspectRatio(
    editContextAspectRatio: string | undefined,
    generationParams: GenerationParams | null | undefined,
): CarouselEditAspectRatio {
    if (
        editContextAspectRatio &&
        (CAROUSEL_EDIT_ASPECT_RATIOS as readonly string[]).includes(editContextAspectRatio)
    ) {
        return editContextAspectRatio as CarouselEditAspectRatio;
    }
    if (
        generationParams?.aspect_ratio &&
        (CAROUSEL_EDIT_ASPECT_RATIOS as readonly string[]).includes(generationParams.aspect_ratio)
    ) {
        return generationParams.aspect_ratio as CarouselEditAspectRatio;
    }
    return "1:1";
}

/** SC1: ONE layout archetype for the whole carousel. On edit we recover it from
 *  whichever slide already recorded one — first VALID value wins, because 25-12
 *  writes the identical carousel-level value into every slide's typography_meta.
 *  Never throws on a malformed/unrecognized stored value. */
export function resolveCarouselLayoutArchetype(
    metas: Array<TypographyMeta | null | undefined>,
): LayoutArchetypeId {
    for (const meta of metas) {
        const id = meta?.layout_archetype_id;
        if (id && (LAYOUT_ARCHETYPE_IDS as readonly string[]).includes(id)) {
            return id as LayoutArchetypeId;
        }
    }
    return DEFAULT_LAYOUT_ARCHETYPE_ID;
}

/**
 * Phase 25 (CRSL2-02, mirrors TYPO-07). Text-only slide edits become a
 * compositor-only fast path: no AI image call at all, re-render text over the
 * existing base_image_url. Same predicate as edit.routes.ts's isTextOnlyEdit
 * minus the isVideoPost term — a carousel slide is never a video.
 */
export function isSlideTextOnlyEdit(params: {
    textOnlyFlag: boolean | undefined;
    target: SlideEditTarget | null;
    source: "manual" | "quick_remake";
}): boolean {
    return (
        params.textOnlyFlag === true &&
        params.target !== null &&
        params.target.isBaseImage === true &&
        params.source !== "quick_remake"
    );
}

/**
 * Log a generation error to the database
 */
async function logGenerationError(params: {
    userId: string | null;
    errorMessage: string;
    errorType:
        | "auth"
        | "validation"
        | "configuration"
        | "credits"
        | "text_generation"
        | "image_generation"
        | "video_generation"
        | "upload"
        | "database"
        | "unknown";
    requestParams?: Record<string, unknown>;
}): Promise<void> {
    try {
        const supabase = createAdminSupabase();
        const { error } = await supabase.from("generation_logs").insert({
            user_id: params.userId,
            status: "failed",
            error_message: params.errorMessage,
            error_type: params.errorType,
            request_params: params.requestParams || null,
        });
        if (error) {
            console.error("Failed to insert generation error log:", error);
        }
    } catch (logError) {
        // Don't let logging errors crash the app
        console.error("Failed to log generation error:", logError);
    }
}

function sanitizeRequestForLogging(body: unknown): Record<string, unknown> {
    const payload = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
    return {
        prompt: typeof payload.prompt === "string" ? payload.prompt.slice(0, 200) : undefined,
        slide_count: typeof payload.slide_count === "number" ? payload.slide_count : undefined,
        aspect_ratio: typeof payload.aspect_ratio === "string" ? payload.aspect_ratio : undefined,
        post_mood: typeof payload.post_mood === "string" ? payload.post_mood : undefined,
        content_language: typeof payload.content_language === "string" ? payload.content_language : undefined,
        text_style_id: typeof payload.text_style_id === "string" ? payload.text_style_id : undefined,
        text_style_ids: Array.isArray(payload.text_style_ids)
            ? payload.text_style_ids.filter((v): v is string => typeof v === "string")
            : undefined,
        use_logo: typeof payload.use_logo === "boolean" ? payload.use_logo : undefined,
        logo_position: typeof payload.logo_position === "string" ? payload.logo_position : undefined,
        idempotency_key: typeof payload.idempotency_key === "string" ? payload.idempotency_key : undefined,
    };
}

const router = Router();

// Rate limiter for /api/carousel/generate (HARD-01) — 30 req / 5 min, admin-bypass.
const aiPaidLimiter = aiRateLimit(DEFAULT_AI_LIMITS.paid_image_video);

/**
 * POST /api/carousel/generate
 * Generates a multi-slide Instagram carousel with per-slide SSE progress.
 * Idempotency: duplicate idempotency_key returns the existing post as JSON 200.
 */
router.post("/api/carousel/generate", async (req: Request, res: Response) => {
    // 1. Authenticate
    const authResult = await authenticateUser(req as AuthenticatedRequest);
    if (!authResult.success) {
        await logGenerationError({
            userId: null,
            errorMessage: authResult.message,
            errorType: "auth",
            requestParams: sanitizeRequestForLogging(req.body),
        });
        res.status(authResult.statusCode).json({ message: authResult.message });
        return;
    }
    return withGenerationProvider(authResult.user.id, () => handleCarouselGeneration(req, res, authResult));
});

async function handleCarouselGeneration(req: Request, res: Response, { user, supabase }: AuthResult) {

    // 2. Fetch profile
    const { data: profile } = await supabase
        .from("profiles")
        .select("is_admin, is_affiliate, is_business, api_key, openai_api_key, image_provider, openrouter_api_key")
        .eq("id", user.id)
        .single();

    // ── Rate limit gate (HARD-01) ──
    // Attach to req so the limiter's keyGenerator/skip can read them.
    (req as any).user = user;
    (req as any).profile = profile;
    await new Promise<void>((resolve) => {
        aiPaidLimiter(req as any, res as any, () => {
            resolve();
        });
    });
    if (res.headersSent) {
        return;
    }

    const usesOpenAI = Boolean(getSelectedOpenAIKey());
    const ownApiKey = usesOpenAI || usesOwnApiKey(profile);

    // 3. Resolve AI key — Phase 21.1 (GATE-06) affiliate-aware gate. A BARE
    // getGeminiApiKey() hard gate here would 400 every affiliate who configured
    // only an OpenRouter key (their Settings Gemini field is now optional and
    // scoped to video, and carousels have no video path). openRouterApiKey stays
    // "" for non-affiliates on purpose: gateway call sites fall back to
    // config.OPENROUTER_API_KEY.
    let geminiApiKey = "";
    let openRouterApiKey = "";
    if (ownApiKey && !usesOpenAI) {
        const { key, error } = await getOpenRouterApiKey(profile);
        if (error) {
            await logGenerationError({
                userId: user.id,
                errorMessage: error,
                errorType: "configuration",
                requestParams: sanitizeRequestForLogging(req.body),
            });
            return res.status(400).json({ message: error });
        }
        openRouterApiKey = key;
    } else if (!usesOpenAI) {
        const { key, error } = await getGeminiApiKey(profile);
        if (error) {
            await logGenerationError({
                userId: user.id,
                errorMessage: error,
                errorType: "configuration",
                requestParams: sanitizeRequestForLogging(req.body),
            });
            return res.status(400).json({ message: error });
        }
        geminiApiKey = key;
    }

    // 4. Fetch brand
    const { data: brand, error: brandError } = await supabase
        .from("brands").select("*").eq("user_id", user.id).single();
    if (brandError || !brand) {
        await logGenerationError({
            userId: user.id,
            errorMessage: "No brand profile found. Please complete onboarding.",
            errorType: "configuration",
            requestParams: sanitizeRequestForLogging(req.body),
        });
        return res.status(400).json({ message: "No brand profile found. Please complete onboarding." });
    }

    // 5. Validate body with carouselRequestSchema
    const parseResult = carouselRequestSchema.safeParse(req.body);
    if (!parseResult.success) {
        const validationMessage = "Invalid request: " + parseResult.error.errors.map(e => e.message).join(", ");
        await logGenerationError({
            userId: user.id,
            errorMessage: validationMessage,
            errorType: "validation",
            requestParams: sanitizeRequestForLogging(req.body),
        });
        return res.status(400).json({ message: validationMessage });
    }
    const parsed: CarouselRequest = parseResult.data;
    const sanitizedRequestParams = sanitizeRequestForLogging(req.body);

    // 6. Idempotency pre-flight (D-01, D-02 — pessimistic SELECT before service call).
    //    Use ADMIN client so we bypass RLS for the read; scope manually via user_id equality.
    const adminSb = createAdminSupabase();
    const { data: existingPost } = await adminSb
        .from("posts")
        .select("*")
        .eq("idempotency_key", parsed.idempotency_key)
        .eq("user_id", user.id)
        .maybeSingle();
    if (existingPost) {
        const { data: slides, error } = await adminSb.from("post_slides")
            .select("slide_number, image_url").eq("post_id", existingPost.id).order("slide_number");
        if (error || !slides?.length) return res.status(409).json({ message: "Check your gallery before retrying." });
        return res.status(200).json({
            idempotent: true,
            post: existingPost,
            status: existingPost.status,
            saved_slide_count: slides.length,
            slides,
            image_urls: slides.map(slide => slide.image_url),
            caption: existingPost.caption,
        });
    }

    // 7. Credit gate (pass slide_count as 4th arg for BILL-01).
    const creditStatus = !ownApiKey
        ? await checkCredits(user.id, "generate", false, parsed.slide_count)
        : null;
    if (creditStatus && !creditStatus.allowed) {
        const denialReason = creditStatus.denial_reason || null;
        const isBudgetReached = denialReason === "usage_budget_reached";
        const isUpgradeRequired = denialReason === "upgrade_required";
        const isSubscriptionMissing = denialReason === "inactive_subscription";
        const error = isBudgetReached
            ? "usage_budget_reached"
            : isUpgradeRequired
                ? "upgrade_required"
                : isSubscriptionMissing
                    ? "subscription_required"
                    : "insufficient_credits";
        const message = isBudgetReached
            ? "Additional usage budget reached. Increase your budget in Billing to continue."
            : isUpgradeRequired
                ? "Your free generations have been used. Upgrade to a paid plan to continue."
                : isSubscriptionMissing
                    ? "An active subscription is required to continue."
                    : "Insufficient credits. Add credits to continue.";
        await logGenerationError({
            userId: user.id,
            errorMessage: message,
            errorType: "credits",
            requestParams: sanitizedRequestParams,
        });
        return res.status(402).json({
            error,
            message,
            balance_micros: creditStatus.balance_micros,
            estimated_cost_micros: creditStatus.estimated_cost_micros,
            usage_budget_micros: creditStatus.usage_budget_micros ?? null,
            usage_budget_remaining_micros: creditStatus.usage_budget_remaining_micros ?? null,
            additional_usage_this_month_micros: creditStatus.additional_usage_this_month_micros ?? null,
        });
    }

    // ── Initialize SSE stream ──
    const claimedPostId = await claimGeneration(user.id, parsed.idempotency_key, "carousel");
    if (!claimedPostId) {
        return res.status(409).json({ code: "generation_pending", message: "This request was already received. Check your library before retrying." });
    }
    const sse = initSSE(res);
    sse.startHeartbeat();
    sse.sendProgress("auth", "Verified. Starting carousel generation...", 2);

    // AbortController + safety timer (D-09) — configurable via GENERATION_SAFETY_TIMEOUT_MS.
    const controller = new AbortController();
    const safetyTimer = setTimeout(() => {
        controller.abort();
    }, CAROUSEL_SAFETY_TIMEOUT_MS);

    try {
    // Progress mapping (D-05). Progress slots:
    //   auth: 2, text_plan_start: 5, text_plan_complete: 10
    //   per slide i (1-indexed): 10 + i * floor(80 / slideCount)
    //   complete: 95 (then service complete → 100 via sendComplete)
    const slideCount = parsed.slide_count;
    const perSlideStep = Math.floor(80 / slideCount);
    const mapProgress = (event: CarouselProgressEvent) => {
        if (sse.isClosed()) return;
        switch (event.type) {
            case "text_plan_start":
                sse.sendProgress("text_plan", "Crafting slide plan...", 5);
                break;
            case "text_plan_complete":
                sse.sendProgress("text_plan", "Plan ready. Generating slides...", 10);
                break;
            case "slide_start":
                sse.sendProgress(
                    `slide_${event.slideNumber}`,
                    `Generating slide ${event.slideNumber} of ${slideCount}...`,
                    10 + event.slideNumber * perSlideStep,
                );
                break;
            case "slide_complete":
                sse.sendProgress(
                    `slide_${event.slideNumber}`,
                    `Slide ${event.slideNumber} ready.`,
                    10 + event.slideNumber * perSlideStep,
                );
                break;
            case "slide_failed":
                sse.sendProgress(
                    `slide_${event.slideNumber}`,
                    `Slide ${event.slideNumber} retrying or skipped: ${event.reason.slice(0, 80)}`,
                    10 + event.slideNumber * perSlideStep,
                );
                break;
            case "complete":
                // The service emits this RIGHT before returning (or before
                // throwing CarouselAbortedError). Don't sendComplete here —
                // the route does that after billing. Just emit one last
                // progress tick for the UI.
                sse.sendProgress(
                    "finalizing",
                    event.status === "draft"
                        ? `Carousel saved as draft (${event.savedSlideCount} slide(s)).`
                        : `All ${event.savedSlideCount} slides ready. Finalizing...`,
                    95,
                );
                break;
        }
    };

    // Style catalog + key resolution already done. Call the service.
    let result: Awaited<ReturnType<typeof generateCarousel>> | null = null;
    let abortedPartial: { savedSlideCount: number } | null = null;
    try {
        const styleCatalog = await getStyleCatalogPayload();
        const imageProvider = await getActiveImageProvider(profile);
        let openaiKeyForImage: string | undefined;
        if (imageProvider.name === "openai") {
            const openaiKeyRes = await getOpenAIApiKey(profile);
            if (openaiKeyRes.error) {
                clearTimeout(safetyTimer);
                if (!sse.isClosed()) {
                    sse.sendError({ message: openaiKeyRes.error, statusCode: 400 });
                }
                return;
            }
            openaiKeyForImage = openaiKeyRes.key;
        }
        // Phase 21.1 (GATE-06) — RESEARCH Pitfall 3: geminiApiKey is "" for
        // affiliates here; passing it would silently re-bill the platform.
        const imageApiKey = selectImageApiKey({
            providerName: imageProvider.name,
            geminiApiKey,
            openRouterApiKey,
            openaiApiKey: openaiKeyForImage,
        });
        result = await generateCarousel({
            userId: user.id,
            apiKey: geminiApiKey,
            imageProvider,
            imageApiKey,
            openRouterApiKey,
            brand: brand as any,
            styleCatalog,
            prompt: parsed.prompt,
            referenceImages: parsed.reference_images,
            slideCount: parsed.slide_count,
            aspectRatio: parsed.aspect_ratio,
            postMood: parsed.post_mood,
            contentLanguage: parsed.content_language,
            idempotencyKey: parsed.idempotency_key,
            textStyleIds: parsed.text_style_ids,
            useLogo: parsed.use_logo,
            logoPosition: parsed.logo_position,
            signal: controller.signal,
            onProgress: mapProgress,
        });
    } catch (err) {
        if (err instanceof CarouselAbortedError) {
            if (err.savedSlideCount >= 1) {
                // Partial success via safety timer / client disconnect. The
                // service already persisted the post + slides before throwing.
                abortedPartial = { savedSlideCount: err.savedSlideCount };
                // Fall through to billing by re-fetching the saved post below.
            } else {
                await logGenerationError({
                    userId: user.id,
                    errorMessage: "Carousel aborted before slide 1 completed",
                    errorType: "image_generation",
                    requestParams: sanitizedRequestParams,
                });
                if (!sse.isClosed()) {
                    sse.sendError({
                        message: "Carousel aborted before any slide completed. No credits charged.",
                        error: "carousel_aborted",
                        statusCode: 504,
                    });
                }
                return;
            }
        } else if (err instanceof CarouselFullFailureError) {
            await logGenerationError({
                userId: user.id,
                errorMessage: err.message,
                errorType: "image_generation",
                requestParams: sanitizedRequestParams,
            });
            if (!sse.isClosed()) {
                sse.sendError({
                    message: err.message,
                    error: "carousel_full_failure",
                    statusCode: 500,
                });
            }
            return;
        } else if (err instanceof CarouselTextPlanError) {
            await logGenerationError({
                userId: user.id,
                errorMessage: err.message,
                errorType: "text_generation",
                requestParams: sanitizedRequestParams,
            });
            if (!sse.isClosed()) {
                sse.sendError({
                    message: "Unable to plan this carousel. Please try a different prompt.",
                    error: "text_plan_failed",
                    statusCode: 500,
                });
            }
            return;
        } else if (err instanceof CarouselInvalidAspectError) {
            if (!sse.isClosed()) {
                sse.sendError({
                    message: err.message,
                    error: "invalid_aspect_ratio",
                    statusCode: 400,
                });
            }
            return;
        } else {
            const message = err instanceof Error ? err.message : "Carousel generation failed";
            await logGenerationError({
                userId: user.id,
                errorMessage: message,
                errorType: "unknown",
                requestParams: sanitizedRequestParams,
            }).catch(() => {});
            if (!sse.isClosed()) {
                sse.sendError({ message, statusCode: 500 });
            }
            return;
        }
    }

    // If we fell through via abortedPartial, rehydrate the result from DB.
    if (!result && abortedPartial) {
        const { data: postRow } = await adminSb
            .from("posts")
            .select("*")
            .eq("idempotency_key", parsed.idempotency_key)
            .eq("user_id", user.id)
            .maybeSingle();
        const { data: slideRows } = await adminSb
            .from("post_slides")
            .select("slide_number, image_url, thumbnail_url")
            .eq("post_id", postRow?.id)
            .order("slide_number");
        if (!postRow || !slideRows?.length) {
            if (!sse.isClosed()) {
                sse.sendError({
                    message: "Carousel aborted but partial state could not be recovered.",
                    error: "carousel_aborted",
                    statusCode: 504,
                });
            }
            return;
        }
        // Rebuild a minimal result object shape for the billing block.
        result = {
            postId: postRow.id,
            status: postRow.status as "completed" | "draft",
            slideCount: slideRows.length,
            slides: slideRows.map((s: any) => ({
                slideNumber: s.slide_number,
                imageUrl: s.image_url,
                thumbnailUrl: s.thumbnail_url,
            })),
            caption: postRow.caption ?? "",
            sharedStyle: "",
            tokenTotals: {
                // Aborted before service returned — we don't have accurate token counts.
                // Fall back to zero totals so recordUsageEvent uses the operation-fallback
                // cost and the user is billed only the flat fallback rate for the aborted run.
                textInputTokens: 0,
                textOutputTokens: 0,
                imageInputTokens: 0,
                imageOutputTokens: 0,
            },
            textModel: "gemini-2.5-flash",
            imageModel: "gemini-3.1-flash-image-preview",
        };
    }

    if (!result) {
        if (!sse.isClosed()) {
            sse.sendError({ message: "Carousel generation produced no result", statusCode: 500 });
        }
        return;
    }

    // ── Billing (BILL-02, BILL-03). ONE recordUsageEvent call per carousel.
    const usage = await prepareUsageEvent(
        user.id,
        result.postId,
        "generate",
        {
            text_input_tokens: result.tokenTotals.textInputTokens,
            text_output_tokens: result.tokenTotals.textOutputTokens,
            image_input_tokens: result.tokenTotals.imageInputTokens,
            image_output_tokens: result.tokenTotals.imageOutputTokens,
        },
        {
            text_model: result.textModel,
            image_model: result.imageModel,
        },
        result.costUsdMicrosTotal,               // realCostUsdMicros — undefined on direct/aborted runs
        creditStatus?.estimated_cost_micros,     // estimatedCostMicros — slide-count-multiplied pre-call estimate
    );
    await settleGeneration(parsed.idempotency_key, usage, !ownApiKey && !!creditStatus);

    // ── Final SSE complete event (D-03 shape) ──
    // Fetch the persisted post so the client gets the real DB row.
    const { data: finalPost } = await adminSb
        .from("posts")
        .select("*")
        .eq("id", result.postId)
        .maybeSingle();

    sse.sendComplete({
        type: "complete",
        post: finalPost,
        status: result.status,
        saved_slide_count: result.slideCount,
        slides: result.slides.map(s => ({ slide_number: s.slideNumber, image_url: s.imageUrl })),
        image_urls: result.slides.map((s) => s.imageUrl),
        caption: result.caption,
    });
    } finally {
        clearTimeout(safetyTimer);
    }
}

/**
 * Log a slide edit error to the database
 */
async function logSlideEditError(params: {
    userId: string | null;
    errorMessage: string;
    errorType: "image_generation" | "upload" | "database" | "unknown";
    requestParams?: Record<string, unknown>;
}): Promise<void> {
    try {
        const sb = createAdminSupabase();
        const { error } = await sb.from("generation_logs").insert({
            user_id: params.userId,
            status: "failed",
            error_message: params.errorMessage || "Slide edit failed",
            error_type: params.errorType,
            request_params: params.requestParams || null,
        });
        if (error) {
            console.error("Failed to insert slide edit error log:", error);
        }
    } catch (logError) {
        console.error("Failed to log slide edit error:", logError);
    }
}

/**
 * POST /api/carousel/slide/edit
 * Edit a single carousel slide by slide_id. Streams progress via SSE.
 * - Bills 1× edit credit (no slideCount multiplier) — CRSL-EDIT-04
 * - Passes slide-1 image as additionalRefs[0] for slides 2..N — CRSL-EDIT-05
 * - Inserts a row into post_slide_versions on success — CRSL-EDIT-03
 * - Handles source: "quick_remake" by injecting post.ai_prompt_used as regeneration seed
 *
 * Phase 25 (CRSL2-02/CRSL2-04): typography-aware. Edits post_slides.base_image_url
 * (the pre-typography frame), then re-runs crop -> compositeTypography -> logo
 * overlay with the carousel-level layout archetype, mirroring edit.routes.ts's
 * base-image edit pattern. Slides with base_image_url IS NULL (created before
 * this migration) take the LEGACY branch: the flattened image is AI-edited
 * directly, with no re-crop, no compositor, and no logo re-overlay.
 * NOTE: Caption regeneration is intentionally skipped for slide-level edits —
 *       the carousel caption is master-text scoped to the full post (CRSL-09).
 */
router.post("/api/carousel/slide/edit", async (req: Request, res: Response) => {
    let currentUserId: string | null = null;
    let requestContext: Record<string, unknown> | undefined;
    try {
        // 1. Auth
        const token = req.headers.authorization?.replace("Bearer ", "");
        if (!token) {
            return res.status(401).json({ message: "Authentication required" });
        }
        const supabase = createServerSupabase(token);
        const {
            data: { user },
            error: authError,
        } = await supabase.auth.getUser(token);
        if (authError || !user) {
            return res.status(401).json({ message: "Invalid authentication" });
        }
        currentUserId = user.id;

        // 2. Validate body
        const parseResult = editSlideRequestSchema.safeParse(req.body);
        if (!parseResult.success) {
            return res.status(400).json({
                message:
                    "Invalid request: " +
                    parseResult.error.errors.map((e) => e.message).join(", "),
            });
        }
        const { slide_id, post_id, edit_prompt, content_language, source, edit_context } =
            parseResult.data;

        // 3. Effective edit context for quick_remake (mirrors edit.routes.ts lines 94–116)
        const effectiveEditContext =
            source === "quick_remake"
                ? {
                      goal_text:
                          edit_context?.goal_text ||
                          "Create a fresh variation that preserves the same main subject, commercial meaning, and brand feel.",
                      focus_areas:
                          edit_context?.focus_areas?.length
                              ? edit_context.focus_areas
                              : ["subject", "style", "composition"],
                      focus_details:
                          edit_context?.focus_details ||
                          "Keep the main subject recognizable, preserve the offer/message, and explore a new composition without drifting away from the concept.",
                      text_mode: edit_context?.text_mode || "keep",
                      replacement_text: edit_context?.replacement_text,
                      text_style_id: edit_context?.text_style_id,
                      text_style_ids: edit_context?.text_style_ids,
                      preserve_brand_colors: edit_context?.preserve_brand_colors,
                      preserve_layout: edit_context?.preserve_layout ?? false,
                      extra_notes:
                          edit_context?.extra_notes ||
                          "Refresh the creative direction while keeping the brand identity and visible commercial intent consistent.",
                  }
                : edit_context;

        requestContext = {
            slide_id,
            post_id,
            source,
            content_language,
            has_edit_context: Boolean(effectiveEditContext),
        };

        // 4. Ownership + slide fetch (DO NOT trust client-sent slide_number — RESEARCH.md Pitfall 5)
        const { data: slide } = await supabase
            .from("post_slides")
            .select("id, post_id, slide_number, image_url, base_image_url, typography_meta, posts!inner(id, user_id, content_type, ai_prompt_used, generation_params)")
            .eq("id", slide_id)
            .eq("posts.user_id", user.id)
            .single() as { data: {
                id: string;
                post_id: string;
                slide_number: number;
                image_url: string;
                base_image_url: string | null;
                typography_meta: TypographyMeta | null;
                posts: {
                    id: string;
                    user_id: string;
                    content_type: string;
                    ai_prompt_used: string | null;
                    generation_params: GenerationParams | null;
                };
            } | null };

        if (!slide) {
            return res.status(404).json({ message: "Slide not found or access denied" });
        }
        if (slide.post_id !== post_id) {
            return res.status(403).json({ message: "slide_id does not belong to the provided post_id" });
        }
        if (slide.posts.content_type !== "carousel") {
            return res.status(400).json({ message: "Not a carousel slide" });
        }

        return await withGenerationProvider(user.id, async () => {
            // 5. Profile + key resolution
            const { data: editProfile } = await supabase
                .from("profiles")
                .select("is_admin, is_affiliate, api_key, openai_api_key, image_provider, openrouter_api_key")
                .eq("id", user.id)
                .single();

            const usesOpenAI = Boolean(getSelectedOpenAIKey());
            const ownApiKey = usesOpenAI || usesOwnApiKey(editProfile);

            // Phase 21.1 (GATE-06) affiliate-aware gate — see the generate handler above.
            // Slide edits are pure image + caption work: no video, and no AI text
            // verify/repair pass is applied to carousel slides (that loop was removed
            // entirely in Phase 23 — TYPO-06), so geminiApiKey legitimately stays ""
            // for affiliates.
            let geminiApiKey = "";
            let openRouterApiKey = "";
            if (ownApiKey && !usesOpenAI) {
                const { key, error } = await getOpenRouterApiKey(editProfile);
                if (error) {
                    return res.status(400).json({ message: error });
                }
                openRouterApiKey = key;
            } else if (!usesOpenAI) {
                const { key, error } = await getGeminiApiKey(editProfile);
                if (error) {
                    return res.status(500).json({ message: error });
                }
                geminiApiKey = key;
            }

            // 6. Brand fetch
            const { data: brand } = await supabase
                .from("brands")
                .select("*")
                .eq("user_id", user.id)
                .single();
            if (!brand) {
                return res.status(400).json({ message: "No brand profile found" });
            }

            // Phase 25 (CRSL2-02): resolve what the AI actually edits — the slide's
            // pre-typography base image for Phase-25 slides, or the LEGACY
            // (base_image_url IS NULL) flattened slide for anything generated earlier.
            const adminSb = createAdminSupabase();
            const { data: slideVersions } = await adminSb
                .from("post_slide_versions")
                .select("version_number, image_url, base_image_url, typography_meta")
                .eq("post_slide_id", slide_id)
                .order("version_number", { ascending: false })
                .limit(1);
            const latestSlideVersion = slideVersions?.[0];
            const nextVersionNumber = (latestSlideVersion?.version_number || 0) + 1;
            const editTarget = resolveSlideEditTarget(slide, latestSlideVersion);
            if (!editTarget) {
                return res.status(400).json({ message: "No slide image found to edit" });
            }

            // 7. Credits gate — 1× edit cost, NO slideCount multiplier (CRSL-EDIT-04 / RESEARCH.md Pitfall 2)
            const creditStatus = !ownApiKey ? await checkCredits(user.id, "edit") : null;
            if (creditStatus && !creditStatus.allowed) {
                const denialReason = creditStatus.denial_reason || null;
                const isBudgetReached = denialReason === "usage_budget_reached";
                const isUpgradeRequired = denialReason === "upgrade_required";
                const isSubscriptionMissing = denialReason === "inactive_subscription";
                const error = isBudgetReached
                    ? "usage_budget_reached"
                    : isUpgradeRequired
                        ? "upgrade_required"
                        : isSubscriptionMissing
                            ? "subscription_required"
                            : "insufficient_credits";
                const message = isBudgetReached
                    ? "Additional usage budget reached. Increase your budget in Billing to continue."
                    : isUpgradeRequired
                        ? "Your free generations have been used. Upgrade to a paid plan to continue."
                        : isSubscriptionMissing
                            ? "An active subscription is required to continue."
                            : "Insufficient credits. Add credits to continue.";
                return res.status(402).json({
                    error,
                    message,
                    balance_micros: creditStatus.balance_micros,
                    estimated_cost_micros: creditStatus.estimated_cost_micros,
                    usage_budget_micros: creditStatus.usage_budget_micros ?? null,
                    usage_budget_remaining_micros: creditStatus.usage_budget_remaining_micros ?? null,
                    additional_usage_this_month_micros: creditStatus.additional_usage_this_month_micros ?? null,
                });
            }

            // 8. Quick remake quota gate (mirrors edit.routes.ts lines 200–209)
            if (source === "quick_remake" && !ownApiKey) {
                const quickRemakeCheck = await canUseQuickRemake(user.id);
                if (!quickRemakeCheck.allowed) {
                    return res.status(402).json({
                        error: "quick_remake_limit_reached",
                        message: "You have reached your quick remake limit. Upgrade to a paid plan for unlimited quick remakes.",
                        quick_remake_remaining: 0,
                    });
                }
            }

            // 9. Style catalog
            const styleCatalog = await getStyleCatalogPayload();
            const imageModel =
                styleCatalog.ai_models?.image_generation || "gemini-3.1-flash-image-preview";

            // ── Initialize SSE stream ──
            const sse = initSSE(res);
            sse.startHeartbeat();
            sse.sendProgress("auth", "Verified. Starting slide edit...", 10);

            const safetyTimer = setTimeout(async () => {
                await logSlideEditError({
                    userId: currentUserId,
                    errorMessage: "Slide edit timed out (exceeded maximum allowed duration)",
                    errorType: "unknown",
                    requestParams: requestContext,
                });
                sse.sendError({ message: "Slide edit timed out. Please try again.", statusCode: 504 });
            }, GENERATION_SAFETY_TIMEOUT_MS);

            try {
                // 10. Download brand logo for edit if available
                let editLogoData: { mimeType: string; data: string } | null = null;
                if (brand.logo_url) {
                    editLogoData = await downloadImageAsBase64(brand.logo_url);
                }

                // 11. Fetch current slide image + slide-1 anchor for slides 2..N (CRSL-EDIT-05)
                sse.sendProgress("image_generation", "Loading slide images...", 20);

                // Phase 25: one query serves both the slide-1 style anchor AND the carousel-level
                // archetype. The anchor is slide 1's BASE image (pre-typography, pre-logo) so the
                // edit model never sees another slide's composited text and never tries to
                // reproduce or "clean up" it. LEGACY carousels fall back to the flattened image,
                // exactly as before.
                const { data: siblingSlides } = await adminSb
                    .from("post_slides")
                    .select("slide_number, image_url, base_image_url, typography_meta")
                    .eq("post_id", post_id)
                    .order("slide_number", { ascending: true });

                const carouselArchetype = resolveCarouselLayoutArchetype([
                    editTarget.priorTypographyMeta,
                    ...(siblingSlides ?? []).map((s: { typography_meta: TypographyMeta | null }) => s.typography_meta),
                ]);

                const editAspectRatio = resolveSlideEditAspectRatio(
                    effectiveEditContext?.aspect_ratio,
                    slide.posts.generation_params,
                );
                const textOnly = isSlideTextOnlyEdit({
                    textOnlyFlag: effectiveEditContext?.text_only,
                    target: editTarget,
                    source,
                });

                const currentResp = await fetch(editTarget.url);
                if (!currentResp.ok) {
                    throw new Error("Failed to fetch slide edit source image");
                }
                const currentBuf = Buffer.from(await currentResp.arrayBuffer());
                const currentBase64 = currentBuf.toString("base64");
                const currentMime =
                    currentResp.headers.get("content-type")?.split(";")[0] || "image/png";

                // Slide-1 style anchor — pass as additionalRefs[0] for slides 2..N. Prefers
                // slide 1's BASE image (pre-typography) — see the comment above.
                let slide1Ref: { mimeType: string; data: string } | undefined;
                if (slide.slide_number > 1) {
                    const slide1Row = (siblingSlides ?? []).find(
                        (s: { slide_number: number }) => s.slide_number === 1,
                    );
                    const anchorUrl = slide1Row?.base_image_url ?? slide1Row?.image_url;
                    if (anchorUrl) {
                        const r = await fetch(anchorUrl);
                        if (r.ok) {
                            const buf = Buffer.from(await r.arrayBuffer());
                            slide1Ref = {
                                mimeType: r.headers.get("content-type")?.split(";")[0] || "image/png",
                                data: buf.toString("base64"),
                            };
                        }
                    }
                }

                // 12. Build edit prompt (mirrors edit.routes.ts image branch, lines 348–413)
                const selectedFocusAreas = effectiveEditContext?.focus_areas?.length
                    ? effectiveEditContext.focus_areas.join(", ")
                    : "No specific focus areas provided.";
                const selectedTextStyleIds = effectiveEditContext?.text_style_ids?.length
                    ? effectiveEditContext.text_style_ids
                    : effectiveEditContext?.text_style_id
                        ? [effectiveEditContext.text_style_id]
                        // Phase 25 (CRSL2-04): fall back to what the carousel was GENERATED with,
                        // so an edit never silently drops the creator's type treatment.
                        : (slide.posts.generation_params?.text_style_ids ?? []);
                const selectedTextStyles =
                    styleCatalog.text_styles?.filter((item: { id: string }) =>
                        selectedTextStyleIds.includes(item.id)
                    ) || [];
                const typographyTreatment = resolveTypographyTreatment(selectedTextStyles);

                const effectiveGoal = effectiveEditContext?.goal_text || edit_prompt;
                const promptSourceLabel = source === "quick_remake" ? "quick_remake" : "manual";

                const languageInstruction =
                    content_language !== "en"
                        ? `\n\nCRITICAL: Any text that appears in the edited image must be in ${LANGUAGE_NAMES[content_language]}.`
                        : "";

                // Phase 25 (CRSL2-02) reverses the old "carousels have no on-slide text"
                // assumption: carousel slides DO carry on-slide text now, but it is
                // composited server-side after this call, exactly like the single-image
                // path. The image model must therefore render none of it.
                const TEXT_FREE_EDIT_RULE =
                    "CRITICAL: Do NOT render, add, keep, or recreate any text, letters, numbers, or typographic marks in the image. All on-image copy is composited server-side after this edit. Preserve calm, uncluttered negative space where a text overlay can sit.";

                const structuredEditInstructions = [
                    `Request source: ${promptSourceLabel}.`,
                    `Primary edit goal: ${effectiveGoal}.`,
                    `Focus areas: ${selectedFocusAreas}`,
                    effectiveEditContext?.focus_details
                        ? `Focus details: ${effectiveEditContext.focus_details}`
                        : "",
                    TEXT_FREE_EDIT_RULE,
                    selectedTextStyles.length > 0
                        ? `Text style presets: ${selectedTextStyles.map((style: { label: string; description: string }) => `${style.label} (${style.description})`).join(", ")}. Use them as a coordinated typography system.`
                        : "",
                    source === "quick_remake"
                        ? "Preserve the recognizable subject and core commercial meaning from the current image."
                        : "",
                    effectiveEditContext?.preserve_brand_colors === true
                        ? "Preserve brand colors."
                        : "",
                    effectiveEditContext?.preserve_brand_colors === false
                        ? "Color updates allowed, but stay on-brand."
                        : "",
                    effectiveEditContext?.preserve_layout === true
                        ? "Preserve layout and element placement as much as possible."
                        : "",
                    effectiveEditContext?.preserve_layout === false
                        ? "Layout can be improved if it benefits the result."
                        : "",
                    effectiveEditContext?.extra_notes
                        ? `Additional notes: ${effectiveEditContext.extra_notes}`
                        : "",
                    // For quick_remake: inject the original carousel prompt as regeneration seed
                    source === "quick_remake" && slide.posts.ai_prompt_used
                        ? `Original carousel intent (regeneration seed): ${slide.posts.ai_prompt_used}`
                        : slide.posts.ai_prompt_used
                            ? `Original carousel generation intent context: ${slide.posts.ai_prompt_used}`
                            : "",
                ]
                    .filter(Boolean)
                    .join("\n");

                // Carousel-specific suffix — provides style-anchor context for slide N>1
                const carouselContextSuffix = `\n\nCarousel context: this is slide ${slide.slide_number} of a multi-slide carousel for "${brand.company_name}". Preserve the carousel's overall visual language. ${slide1Ref ? "A reference image showing slide 1 is provided — match its visual style, color palette, lighting and texture — but do NOT copy its composition, and keep the frame completely text-free." : "This IS slide 1 — your output sets the visual language for the rest of the carousel."}`;

                const editPrompt = `You are a PROFESSIONAL BRAND DESIGNER editing an existing social media carousel image for "${brand.company_name}".${languageInstruction}

Brand context:
- Brand name: ${brand.company_name}
- Industry: ${brand.company_type}
- Brand colors: ${formatBrandColors(brand)}
- Style: ${brand.mood}
${editLogoData ? "- The brand's actual logo image is provided as a reference - use it if the edit requires logo changes" : ""}

Structured edit request:
${structuredEditInstructions}

Modify the image according to the request while maintaining the brand's visual identity and colors.${editLogoData ? " If the logo needs to appear or be updated, use the EXACT logo provided." : ""}${carouselContextSuffix}`;

                // 13. Provider edit call (never call Gemini/OpenAI directly — RESEARCH.md Pitfall 1)
                // Real gateway cost (GATE-05): only populated when the AI image call actually
                // runs; a text-only edit has no gateway image cost, so `undefined` correctly
                // falls through to recordUsageEvent's flat estimate.
                let slideEditCostUsdMicros: number | undefined;
                let newBaseBuffer: Buffer;
                if (textOnly) {
                    // Phase 25 (CRSL2-02, mirrors TYPO-07): re-render type over the existing
                    // base image. NO AI image call, NO re-crop — the base is already correct.
                    sse.sendProgress("typography", "Recomposing slide text...", 45);
                    newBaseBuffer = currentBuf;
                } else {
                    sse.sendProgress("image_generation", "Editing slide...", 35);
                    // getActiveImageProvider/selectImageApiKey/openaiKeyForImage resolution
                    // lives inside this branch (not shared with the text-only path) because
                    // it can early-return the whole request on an OpenAI key error.
                    const provider = await getActiveImageProvider(editProfile);
                    let openaiKeyForImage: string | undefined;
                    if (provider.name === "openai") {
                        const openaiKeyRes = await getOpenAIApiKey(editProfile);
                        if (openaiKeyRes.error) {
                            clearTimeout(safetyTimer);
                            sse.sendError({ message: openaiKeyRes.error, statusCode: 400 });
                            return;
                        }
                        openaiKeyForImage = openaiKeyRes.key;
                    }
                    // Phase 21.1 (GATE-06) — RESEARCH Pitfall 3.
                    const imageApiKey = selectImageApiKey({
                        providerName: provider.name,
                        geminiApiKey,
                        openRouterApiKey,
                        openaiApiKey: openaiKeyForImage,
                    });

                    const result = await provider.edit({
                        prompt: editPrompt,
                        currentImage: { mimeType: currentMime, data: currentBase64 },
                        apiKey: imageApiKey,
                        model: imageModel,
                        logoImageData: editLogoData,
                        // CRSL-EDIT-05: pass slide-1 as style anchor for slides 2..N only
                        additionalRefs: slide1Ref ? [slide1Ref] : undefined,
                    });
                    slideEditCostUsdMicros = result.costUsdMicros;

                    // LEGACY (base_image_url IS NULL): never re-crop a flattened legacy slide.
                    newBaseBuffer = editTarget.isBaseImage
                        ? await cropToExactAspectRatio(result.buffer, editAspectRatio)
                        : result.buffer;
                }

                // Phase 25 (CRSL2-02/CRSL2-04): re-composite pipeline. Mirrors
                // edit.routes.ts's base-image branch exactly — crop already happened
                // above; from here it's persist-base -> typography -> logo.
                // nextVersionNumber was resolved earlier (Phase 25, alongside editTarget);
                // versionId is needed here (base image path) as well as by step 14 below.
                const versionId = randomUUID();
                let newBaseImageUrl: string | null = null;
                let newTypographyMeta: TypographyMeta | null = null;
                let newImageBuffer: Buffer = newBaseBuffer;

                if (editTarget.isBaseImage) {
                    // Persist the new pre-typography base image (lossless PNG) so the NEXT edit
                    // of this slide also starts from a clean, text-free frame.
                    try {
                        newBaseImageUrl = await putObject({
                            key: `${user.id}/carousel/${post_id}/slide-${slide.slide_number}-v${nextVersionNumber}-${versionId}-base.png`,
                            body: newBaseBuffer,
                            contentType: "image/png",
                        });
                    } catch (baseUploadError) {
                        // Non-fatal, exactly like 25-12's slide base upload: the slide still
                        // ships; the NEXT edit of it just falls back to the LEGACY branch.
                        console.warn("Slide base image upload failed (non-critical):", baseUploadError);
                    }

                    const blocks = resolveEditTextBlocks(
                        effectiveEditContext?.text_mode,
                        effectiveEditContext?.replacement_text,
                        editTarget.priorTypographyMeta,
                    );
                    if (blocks.length > 0) {
                        sse.sendProgress("typography", "Composing slide text...", 60);
                        const composed = await compositeTypography({
                            baseImageBuffer: newBaseBuffer,
                            textBlocks: blocks,
                            layoutArchetypeId: carouselArchetype,   // SC1: the CAROUSEL-level archetype, never a per-slide one
                            aspectRatio: editAspectRatio,
                            treatment: typographyTreatment,          // CRSL2-04
                        });
                        newImageBuffer = composed.buffer;
                        newTypographyMeta = composed.meta;
                    }

                    // Logo overlay — positional only (contrast-aware treatment is Phase 26).
                    // logoImageData: editLogoData ALSO stays on the provider.edit() call above —
                    // edit.routes.ts does the same (passes the logo to the model AND composites
                    // it deterministically afterwards). Mirroring is the point — this asymmetry
                    // is intentional, not a bug to "fix" here.
                    const effectiveUseLogo =
                        effectiveEditContext?.use_logo ?? slide.posts.generation_params?.use_logo ?? false;
                    if (effectiveUseLogo && editLogoData?.data) {
                        sse.sendProgress("logo_overlay", "Applying logo overlay...", 68);
                        try {
                            const logoBuffer = Buffer.from(editLogoData.data, "base64");
                            const effectiveLogoPosition =
                                effectiveEditContext?.logo_position ??
                                slide.posts.generation_params?.logo_position ??
                                "bottom-right";
                            newImageBuffer = await applyLogoOverlay(newImageBuffer, logoBuffer, effectiveLogoPosition);
                        } catch (logoError) {
                            console.warn("Logo overlay failed during slide edit, continuing without overlay:", logoError);
                        }
                    }
                }
                // LEGACY slides (editTarget.isBaseImage === false) fall through with
                // newImageBuffer === the AI-edited flattened slide, exactly as before Phase 25 —
                // no crop, no compositor, no logo re-overlay, no lockout.

                // 14. Optimize + upload
                sse.sendProgress("optimization", "Optimizing slide image...", 65);

                const originalSize = newImageBuffer.length;
                const { image: optimizedImage, thumbnail } = await processImageWithThumbnail(newImageBuffer);
                console.log(`[Slide Edit Optimization] slide ${slide.slide_number}: ${formatBytes(originalSize)} → ${formatBytes(optimizedImage.sizeBytes)}`);

                // Storage key: mirrors carousel-generation.service.ts convention
                const imageKey = `${user.id}/carousel/${post_id}/slide-${slide.slide_number}-v${nextVersionNumber}-${versionId}.webp`;
                const thumbnailKey = `${user.id}/thumbnails/carousel/${post_id}/slide-${slide.slide_number}-v${nextVersionNumber}-${versionId}.webp`;

                const publicUrl = await putObject({
                    key: imageKey,
                    body: optimizedImage.buffer,
                    contentType: "image/webp",
                });

                let thumbnailUrl: string | null = null;
                try {
                    thumbnailUrl = await putObject({
                        key: thumbnailKey,
                        body: thumbnail.buffer,
                        contentType: "image/webp",
                    });
                } catch (thumbError) {
                    console.warn("Thumbnail upload failed (non-critical):", thumbError);
                }

                if (sse.isClosed()) throw new Error("Client disconnected");

                // 15. Insert post_slide_versions row (CRSL-EDIT-03)
                // Use createAdminSupabase() to bypass RLS — consistent with carousel-generation.service.ts (RESEARCH.md Pitfall 4)
                sse.sendProgress("saving", "Saving slide version...", 90);
                const { data: newVersion, error: insErr } = await adminSb
                    .from("post_slide_versions")
                    .insert({
                        post_slide_id: slide_id,
                        version_number: nextVersionNumber,
                        image_url: publicUrl,
                        thumbnail_url: thumbnailUrl,
                        edit_prompt: edit_prompt,
                        base_image_url: newBaseImageUrl,
                        typography_meta: newTypographyMeta,
                    })
                    .select()
                    .single();
                if (insErr || !newVersion) {
                    throw new Error("Failed to save slide version");
                }

                // 16. Update post_slides.image_url to new version URL (latest-wins for gallery display)
                // Prior URL is preserved in the post_slide_versions row, maintaining full history.
                await adminSb
                    .from("post_slides")
                    .update({
                        image_url: publicUrl,
                        thumbnail_url: thumbnailUrl,
                        // Phase 25: only for base-image slides. A LEGACY slide keeps its NULLs so
                        // resolveSlideEditTarget keeps routing it down the LEGACY branch forever.
                        ...(editTarget.isBaseImage
                            ? { base_image_url: newBaseImageUrl, typography_meta: newTypographyMeta }
                            : {}),
                    })
                    .eq("id", slide_id);

                // 17. Record usage + deduct credits
                const usageEvent = await recordUsageEvent(
                    user.id,
                    post_id,
                    "edit",
                    {},
                    { image_model: imageModel },
                    slideEditCostUsdMicros,                   // realCostUsdMicros — undefined for text-only edits (no gateway image call)
                    creditStatus?.estimated_cost_micros,     // estimatedCostMicros
                );
                if (!ownApiKey) {
                    await deductCredits(
                        user.id,
                        usageEvent.id,
                        usageEvent.cost_usd_micros,
                        usageEvent.charged_amount_micros,
                    );
                }
                if (source === "quick_remake" && !ownApiKey) {
                    await incrementQuickRemakeCount(user.id);
                }

                // 18. Marketing tracking
                void trackMarketingEvent({
                    event_name: "edit",
                    event_key: `edit:slide:${newVersion.id}`,
                    event_source: "app",
                    user_id: user.id,
                    email: user.email || null,
                    event_payload: {
                        slide_id,
                        slide_number: slide.slide_number,
                        post_id,
                        version_number: newVersion.version_number,
                        content_type: "carousel-slide",
                    },
                    event_source_url: req.get("referer") || getSiteOrigin(req),
                    ip_address: getRequestIp(req),
                    user_agent: req.get("user-agent") || null,
                }).catch((trackingError) => {
                    console.error("Marketing tracking failed (slide edit):", trackingError);
                });

                // 19. SSE complete
                // Slide-level edits do not regenerate the carousel-wide caption — caption is master-text scoped (CRSL-09).
                clearTimeout(safetyTimer);
                sse.sendComplete({
                    slide_version_id: newVersion.id,
                    version_number: newVersion.version_number,
                    image_url: publicUrl,
                    thumbnail_url: thumbnailUrl,
                    slide_id,
                    post_id,
                    slide_number: slide.slide_number,
                });
            } catch (error: any) {
                clearTimeout(safetyTimer);
                console.error("Slide edit error:", error);

                const message = String(error?.message || "An unexpected error occurred during slide editing");

                if (message !== "Client disconnected") {
                    const lower = message.toLowerCase();
                    const errorType: "image_generation" | "upload" | "database" | "unknown" =
                        lower.includes("image generation") || lower.includes("image edit error")
                            ? "image_generation"
                            : lower.includes("upload")
                                ? "upload"
                                : lower.includes("database") || lower.includes("save slide")
                                    ? "database"
                                    : "unknown";

                    await logSlideEditError({
                        userId: currentUserId,
                        errorMessage: message,
                        errorType,
                        requestParams: requestContext,
                    }).catch(() => {});
                }

                if (!sse.isClosed()) {
                    sse.sendError({ message, statusCode: 500 });
                }
            }
        });
    } catch (error: any) {
        // Outer catch handles pre-SSE errors (auth/validation/credits — already handled by early returns above)
        console.error("Slide edit pre-SSE error:", error);
        if (!res.headersSent) {
            return res.status(500).json({
                message: String(error?.message || "An unexpected error occurred during slide editing"),
            });
        }
    }
});

export default router;
