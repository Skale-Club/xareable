/**
 * Admin Cron Observability Routes
 *
 * Mirrors the requireAdminGuard style used by admin-social.routes.ts. Read
 * surface over `public.cron_runs` (server/services/cron-runs.service.ts) —
 * see that file's header for the incident this closes. Read-only: there is
 * no admin write path here, cron_runs rows are written exclusively by the
 * job trigger paths themselves (node-cron + the /api/internal/* HTTP
 * triggers).
 */

import { Router } from "express";
import { z } from "zod";
import { requireAdminGuard } from "../middleware/auth.middleware.js";
import { canCollectOverage } from "../lib/billing-mode.js";
import { cronCadenceMs, getOperationalAlerts } from "../services/operational-alerts.js";
import { getOverageBillingCadenceDays } from "../stripe.js";
import {
    CRON_JOB_NAMES,
    getRecentCronRuns,
    getLatestRunPerJob,
    type CronJobName,
    type CronRunRow,
} from "../services/cron-runs.service.js";

const router = Router();

const DEFAULT_RUNS_LIMIT = 50;
const MAX_RUNS_LIMIT = 200;

const runsQuerySchema = z.object({
    job: z.enum(CRON_JOB_NAMES).optional(),
    limit: z.coerce.number().int().min(1).max(MAX_RUNS_LIMIT).optional(),
});

/** How many missed cycles before a job is flagged stale. */
const STALE_CYCLE_MULTIPLIER = 2;

interface CronJobHealth {
    job_name: CronJobName;
    enabled: boolean;
    has_run: boolean;
    status: CronRunRow["status"] | null;
    started_at: string | null;
    duration_ms: number | null;
    result: unknown;
    error_message: string | null;
    stale: boolean;
}

/**
 * GET /api/admin/cron/runs?job=&limit=
 * Recent runs, newest first (by started_at). `job` filters to one job name;
 * `limit` defaults to 50, capped at 200.
 */
router.get("/api/admin/cron/runs", async (req, res) => {
    const guard = await requireAdminGuard(req, res);
    if (!guard) return;

    const parsed = runsQuerySchema.safeParse(req.query);
    if (!parsed.success) {
        res.status(400).json({ message: "Invalid query", errors: parsed.error.errors });
        return;
    }
    const { job, limit } = parsed.data;

    try {
        const runs = await getRecentCronRuns(limit ?? DEFAULT_RUNS_LIMIT, job);
        res.json({ runs });
    } catch (err) {
        console.error("[admin-cron] getRecentCronRuns failed:", err instanceof Error ? err.message : err);
        res.status(500).json({ message: "Failed to load cron runs" });
    }
});

/**
 * GET /api/admin/cron/health
 * One entry per known job name (CRON_JOB_NAMES) — including jobs that have
 * NEVER run, reported explicitly via `has_run: false` rather than omitted.
 * A job silently missing from this response is the exact failure mode this
 * feature exists to catch, so every known job name always gets an entry.
 */
router.get("/api/admin/cron/health", async (req, res) => {
    const guard = await requireAdminGuard(req, res);
    if (!guard) return;

    try {
        const overageEnabled = canCollectOverage();
        const [latest, overageDays] = await Promise.all([
            getLatestRunPerJob(),
            overageEnabled ? getOverageBillingCadenceDays() : 7,
        ]);
        const now = Date.now();

        const jobs: CronJobHealth[] = CRON_JOB_NAMES.map((jobName) => {
            const run = latest[jobName];
            const enabled = jobName !== "overage_batch" || overageEnabled;
            if (!run) {
                return {
                    job_name: jobName,
                    enabled,
                    has_run: false,
                    status: null,
                    started_at: null,
                    duration_ms: null,
                    result: null,
                    error_message: null,
                    stale: enabled,
                };
            }

            const ageMs = now - new Date(run.started_at).getTime();
            const stale = enabled && ageMs > cronCadenceMs(jobName, overageDays) * STALE_CYCLE_MULTIPLIER;

            return {
                job_name: jobName,
                enabled,
                has_run: true,
                status: run.status,
                started_at: run.started_at,
                duration_ms: run.duration_ms,
                result: run.result,
                error_message: run.error_message,
                stale,
            };
        });

        res.json({ jobs });
    } catch (err) {
        console.error("[admin-cron] getLatestRunPerJob failed:", err instanceof Error ? err.message : err);
        res.status(500).json({ message: "Failed to load cron health" });
    }
});

router.get("/api/admin/cron/alerts", async (req, res) => {
    const guard = await requireAdminGuard(req, res);
    if (!guard) return;
    res.set("Cache-Control", "no-store");
    try {
        res.json(await getOperationalAlerts());
    } catch {
        console.error("[admin-cron] Operational alerts snapshot unavailable");
        res.status(503).json({ message: "Operational alerts are unavailable" });
    }
});

export default router;
