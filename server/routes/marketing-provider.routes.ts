import { Router, type Request, type Response } from "express";
import {
    adminFacebookDatasetStatusSchema,
    adminGA4StatusSchema,
    saveFacebookDatasetSettingsRequestSchema,
    saveGA4SettingsRequestSchema,
    testFacebookDatasetRequestSchema,
    testGA4RequestSchema,
} from "../../shared/schema.js";
import { sendFacebookDatasetTestEvent, sendGa4TestEvent } from "../integrations/marketing-provider-probes.js";
import { requireAdminGuard } from "../middleware/auth.middleware.js";
import { createAdminSupabase } from "../supabase.js";
import { applyEnabledAtUpdate, safeTrimmed, toConnectionStatus } from "./integration-settings.helpers.js";

const router = Router();

function parseFacebookDatasetMetadata(raw: unknown): { test_event_code: string | null } {
    const meta = (raw && typeof raw === "object") ? raw as Record<string, unknown> : {};
    return {
        test_event_code: safeTrimmed(meta.test_event_code),
    };
}

function maskSecret(secret: string | null | undefined): string | null {
    if (!secret) return null;
    if (secret.length <= 10) return "••••••••";
    return `${secret.slice(0, 4)}${"•".repeat(8)}${secret.slice(-4)}`;
}

/**
 * GET /api/admin/ga4
 * Get current GA4 integration settings
 */
router.get("/api/admin/ga4", async (req: Request, res: Response): Promise<void> => {
    const adminResult = await requireAdminGuard(req, res);
    if (!adminResult) return;

    const sb = createAdminSupabase();
    const { data: settings, error } = await sb
        .from("integration_settings")
        .select("*")
        .eq("integration_type", "ga4")
        .maybeSingle();

    if (error && error.code !== "PGRST116") {
        res.status(500).json({ message: error.message });
        return;
    }

    const current = settings || { enabled: false, api_key: null, location_id: null, last_sync_at: null };
    const configured = Boolean(current.api_key && current.location_id);
    const enabled = Boolean(current.enabled && configured);

    res.json(adminGA4StatusSchema.parse({
        configured,
        enabled,
        measurement_id: current.location_id || null,
        api_secret_masked: maskSecret(current.api_key),
        last_tested_at: current.last_sync_at || null,
        connection_status: toConnectionStatus(configured, enabled),
    }));
});

/**
 * PUT /api/admin/ga4
 * Save GA4 integration settings
 */
router.put("/api/admin/ga4", async (req: Request, res: Response): Promise<void> => {
    const adminResult = await requireAdminGuard(req, res);
    if (!adminResult) return;

    const parseResult = saveGA4SettingsRequestSchema.safeParse(req.body);
    if (!parseResult.success) {
        res.status(400).json({ message: "Invalid request", errors: parseResult.error.errors });
        return;
    }

    const { enabled, measurement_id, api_secret } = parseResult.data;
    const sb = createAdminSupabase();
    const { data: existing } = await sb
        .from("integration_settings")
        .select("id, enabled, enabled_at")
        .eq("integration_type", "ga4")
        .maybeSingle();

    const updateData: Record<string, unknown> = {
        updated_at: new Date().toISOString(),
    };
    if (typeof enabled === "boolean") updateData.enabled = enabled;
    applyEnabledAtUpdate(updateData, existing || null, enabled);
    if (measurement_id !== undefined) updateData.location_id = measurement_id;
    if (api_secret !== undefined) updateData.api_key = api_secret;

    const result = existing?.id
        ? await sb.from("integration_settings").update(updateData).eq("id", existing.id).select("*").single()
        : await sb.from("integration_settings").insert({ integration_type: "ga4", ...updateData }).select("*").single();

    if (result.error) {
        res.status(500).json({ message: result.error.message });
        return;
    }

    const settings = result.data;
    const configured = Boolean(settings.api_key && settings.location_id);
    const enabledState = Boolean(settings.enabled && configured);

    res.json(adminGA4StatusSchema.parse({
        configured,
        enabled: enabledState,
        measurement_id: settings.location_id || null,
        api_secret_masked: maskSecret(settings.api_key),
        last_tested_at: settings.last_sync_at || null,
        connection_status: toConnectionStatus(configured, enabledState),
    }));
});

/**
 * POST /api/admin/ga4/test
 * Tests GA4 credentials
 */
router.post("/api/admin/ga4/test", async (req: Request, res: Response): Promise<void> => {
    const adminResult = await requireAdminGuard(req, res);
    if (!adminResult) return;

    const parseResult = testGA4RequestSchema.safeParse(req.body || {});
    if (!parseResult.success) {
        res.status(400).json({ message: "Invalid request", errors: parseResult.error.errors });
        return;
    }

    const sb = createAdminSupabase();
    const { data: settings } = await sb
        .from("integration_settings")
        .select("id, api_key, location_id")
        .eq("integration_type", "ga4")
        .maybeSingle();

    const measurementId = parseResult.data.measurement_id || settings?.location_id || null;
    const apiSecret = parseResult.data.api_secret || settings?.api_key || null;

    if (!measurementId || !apiSecret) {
        res.status(400).json({ success: false, message: "Measurement ID and API Secret are required" });
        return;
    }

    const testResult = await sendGa4TestEvent(measurementId, apiSecret);
    if (!testResult.success) {
        res.status(400).json({ success: false, message: testResult.message });
        return;
    }

    if (settings?.id) {
        await sb.from("integration_settings").update({
            last_sync_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
        }).eq("id", settings.id);
    }

    res.json({ success: true, message: "Connection successful" });
});

/**
 * GET /api/admin/facebook-dataset
 * Get current Facebook Dataset integration settings
 */
router.get("/api/admin/facebook-dataset", async (req: Request, res: Response): Promise<void> => {
    const adminResult = await requireAdminGuard(req, res);
    if (!adminResult) return;

    const sb = createAdminSupabase();
    const { data: settings } = await sb
        .from("integration_settings")
        .select("*")
        .in("integration_type", ["facebook_dataset", "facebook"])
        .order("updated_at", { ascending: false, nullsFirst: false })
        .limit(1)
        .maybeSingle();

    const current = settings || { enabled: false, api_key: null, location_id: null, custom_field_mappings: {}, last_sync_at: null };
    const metadata = parseFacebookDatasetMetadata(current.custom_field_mappings);
    const configured = Boolean(current.api_key && current.location_id);
    const enabled = Boolean(current.enabled && configured);

    res.json(adminFacebookDatasetStatusSchema.parse({
        configured,
        enabled,
        dataset_id: current.location_id || null,
        access_token_masked: maskSecret(current.api_key),
        test_event_code: metadata.test_event_code,
        last_tested_at: current.last_sync_at || null,
        connection_status: toConnectionStatus(configured, enabled),
    }));
});

/**
 * PUT /api/admin/facebook-dataset
 * Save Facebook Dataset integration settings
 */
router.put("/api/admin/facebook-dataset", async (req: Request, res: Response): Promise<void> => {
    const adminResult = await requireAdminGuard(req, res);
    if (!adminResult) return;

    const parseResult = saveFacebookDatasetSettingsRequestSchema.safeParse(req.body);
    if (!parseResult.success) {
        res.status(400).json({ message: "Invalid request", errors: parseResult.error.errors });
        return;
    }

    const { enabled, dataset_id, access_token, test_event_code } = parseResult.data;
    const sb = createAdminSupabase();
    const { data: existing } = await sb
        .from("integration_settings")
        .select("*")
        .in("integration_type", ["facebook_dataset", "facebook"])
        .order("updated_at", { ascending: false, nullsFirst: false })
        .limit(1)
        .maybeSingle();

    const existingMeta = parseFacebookDatasetMetadata(existing?.custom_field_mappings);
    const updateData: Record<string, unknown> = {
        updated_at: new Date().toISOString(),
        custom_field_mappings: {
            test_event_code: test_event_code === undefined ? existingMeta.test_event_code : (test_event_code || null),
        },
    };

    if (typeof enabled === "boolean") updateData.enabled = enabled;
    applyEnabledAtUpdate(updateData, existing || null, enabled);
    if (dataset_id !== undefined) updateData.location_id = dataset_id;
    if (access_token !== undefined) updateData.api_key = access_token;

    if (existing?.integration_type && existing.integration_type !== "facebook_dataset") {
        updateData.integration_type = "facebook_dataset";
    }

    const result = existing?.id
        ? await sb.from("integration_settings").update(updateData).eq("id", existing.id).select("*").single()
        : await sb.from("integration_settings").insert({ integration_type: "facebook_dataset", ...updateData }).select("*").single();

    if (result.error) {
        res.status(500).json({ message: result.error.message });
        return;
    }

    const settings = result.data;
    const metadata = parseFacebookDatasetMetadata(settings.custom_field_mappings);
    const configured = Boolean(settings.api_key && settings.location_id);
    const enabledState = Boolean(settings.enabled && configured);

    res.json(adminFacebookDatasetStatusSchema.parse({
        configured,
        enabled: enabledState,
        dataset_id: settings.location_id || null,
        access_token_masked: maskSecret(settings.api_key),
        test_event_code: metadata.test_event_code,
        last_tested_at: settings.last_sync_at || null,
        connection_status: toConnectionStatus(configured, enabledState),
    }));
});

/**
 * POST /api/admin/facebook-dataset/test
 * Tests Facebook Dataset credentials
 */
router.post("/api/admin/facebook-dataset/test", async (req: Request, res: Response): Promise<void> => {
    const adminResult = await requireAdminGuard(req, res);
    if (!adminResult) return;

    const parseResult = testFacebookDatasetRequestSchema.safeParse(req.body || {});
    if (!parseResult.success) {
        res.status(400).json({ message: "Invalid request", errors: parseResult.error.errors });
        return;
    }

    const sb = createAdminSupabase();
    const { data: settings } = await sb
        .from("integration_settings")
        .select("*")
        .in("integration_type", ["facebook_dataset", "facebook"])
        .order("updated_at", { ascending: false, nullsFirst: false })
        .limit(1)
        .maybeSingle();

    const metadata = parseFacebookDatasetMetadata(settings?.custom_field_mappings);
    const datasetId = parseResult.data.dataset_id || settings?.location_id || null;
    const accessToken = parseResult.data.access_token || settings?.api_key || null;
    const testEventCode = parseResult.data.test_event_code === undefined
        ? metadata.test_event_code
        : (parseResult.data.test_event_code || null);

    if (!datasetId || !accessToken) {
        res.status(400).json({ success: false, message: "Dataset ID and Access Token are required" });
        return;
    }

    const testResult = await sendFacebookDatasetTestEvent(datasetId, accessToken, testEventCode);
    if (!testResult.success) {
        res.status(400).json({ success: false, message: testResult.message });
        return;
    }

    if (settings?.id) {
        await sb.from("integration_settings").update({
            last_sync_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
        }).eq("id", settings.id);
    }

    res.json({ success: true, message: "Connection successful" });
});

export default router;
