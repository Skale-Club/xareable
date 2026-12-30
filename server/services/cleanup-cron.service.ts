import { billingMode } from "../lib/billing-mode.js";
import { retryPendingRenewals } from "./billing-settlement.js";
import { recoverGenerations } from "./generation-jobs.js";
/**
 * Cleanup cron service (Phase 11 + 12; HTTP-trigger path added in Phase 14;
 * social publication sweep added by the Zernio social publishing integration, P2;
 * autopost sweep added by the Autopilot auto-post scheduling system, P1)
 *
 * Five scheduled jobs:
 *   1. runTrashSweep — soft-delete posts past expires_at (sets trashed_at)
 *   2. runPurgeSweep — permanently delete posts in trash > TRASH_RETENTION_DAYS
 *   3. runOverageBillingBatch (in server/stripe.ts) — weekly Stripe overage invoices
 *   4. runPublicationStatusSweep (in social-publish.service.ts) — every 15 min,
 *      refresh post_publications stuck in pending/scheduled (safety net behind webhooks)
 *   5. runAutoPostSweep (in autopost.service.ts) — every 5 min, materialize due
 *      Autopilot slots, generate queued items, and publish due approved items.
 *      Self-guarded by its own in-process lock (see that file) rather than one
 *      declared here, so both trigger paths share the exact same guard.
 *
 * TWO trigger paths coexist:
 *   A) HTTP triggers via /api/internal/cleanup/* + /api/internal/billing/run-overage-batch
 *      Active on Vercel (and any serverless host). Disp via GitHub Actions schedule.
 *      See .github/workflows/cron.yml.
 *
 *   B) Internal node-cron via startCronJobs() called from server/index.ts:httpServer.listen
 *      Active on Hetzner (and any long-running Node host) when running `npm run start`.
 *      NOT active on Vercel because Vercel uses api/handler.ts as the entry, not server/index.ts.
 *
 * Both paths invoke the SAME functions; no logic divergence. Pick the one that matches the
 * deployment. If both are active simultaneously (e.g. Hetzner with GH Actions also enabled),
 * the in-process overageBatchRunning lock prevents double-charges within a single process,
 * but cross-process double-charging IS possible — disable one trigger when running on Hetzner.
 *
 * Every job below is additionally recorded to `public.cron_runs` via
 * runAndRecord()/recordCronRun() (server/services/cron-runs.service.ts) —
 * see that file's header for why. Recording never throws and never changes
 * a job's existing console.log/captureException behavior; it is purely
 * additive. The purge sweep's cron callback also folds in
 * purgeOldCronRuns() (cron_runs retention) rather than adding a sixth
 * schedule.
 */

import cron from "node-cron";
import { createAdminSupabase } from "../supabase.js";
import {
  runOverageBillingBatch,
  getOverageBillingCadenceDays,
} from "../stripe.js";
import { captureException } from "../lib/observability.js";
import { processStorageCleanup, purgeTrashedPostRows } from "./storage-cleanup.service.js";
import { runPublicationStatusSweep } from "./social-publish.service.js";
import { SWEEP_CRON as AUTOPOST_SWEEP_CRON } from "./autopost.service.js";
import { runAutopilotSweep } from "./workspace-autopilot.service.js";
import { runAndRecord, recordCronRun, purgeOldCronRuns } from "./cron-runs.service.js";
import { sweepEditorialChampions } from "./simulagol-editorial.service.js";

/**
 * Trash sweep: set trashed_at = now() for posts whose expires_at has passed
 * and that are not already in trash.
 * @returns number of posts moved to trash
 */
export async function runTrashSweep(): Promise<number> {
  const supabase = createAdminSupabase();
  const now = new Date().toISOString();

  const { data, error } = await supabase
    .from("posts")
    .update({ trashed_at: now })
    .lte("expires_at", now)
    .is("trashed_at", null)
    .select("id");

  if (error) throw error;
  return data?.length ?? 0;
}

/** Purge expired trash and drain the durable queue for both scheduler entry points. */
export async function runPurgeSweep(): Promise<number> {
  const purged = await purgeTrashedPostRows();
  await processStorageCleanup();
  return purged;
}

/**
 * Resolve a cron expression for the overage billing batch from
 * billing_settings.overage_billing_cadence_days (read via stripe.ts helper).
 *
 * Mapping:
 *   1   → daily   ("0 0 * * *")   midnight UTC
 *   7   → weekly  ("0 0 * * 0")   Sunday 00:00 UTC (default)
 *   30  → monthly ("0 0 1 * *")   1st of month 00:00 UTC
 *
 * Any other value falls back to weekly with a console.warn so admins
 * notice and either align the setting or extend the mapping. The
 * inner per-user cadence-due gate inside runOverageBillingBatch()
 * still enforces the exact day count regardless of cron frequency.
 */
async function resolveOverageCronExpression(): Promise<string> {
  let days: number;
  try {
    days = await getOverageBillingCadenceDays();
  } catch (err) {
    console.warn(
      "[Cron] Overage cadence read failed; defaulting to weekly:",
      err,
    );
    return "0 0 * * 0";
  }

  switch (days) {
    case 1:
      return "0 0 * * *";
    case 7:
      return "0 0 * * 0";
    case 30:
      return "0 0 1 * *";
    default:
      console.warn(
        `[Cron] Unrecognized overage cadence ${days} day(s); defaulting to weekly (0 0 * * 0)`,
      );
      return "0 0 * * 0";
  }
}

/**
 * In-process lock: skip a new overage tick if the previous tick is still
 * running. Prevents double-charging users from overlapping cron invocations
 * (per CONTEXT.md decisions — concurrency).
 */
let overageBatchRunning = false;

/**
 * Register all cron jobs. Called from server/index.ts inside httpServer.listen callback.
 * Trash sweep: every 6 hours at minute 0.
 * Purge sweep: every 6 hours at minute 30 (offset to avoid overlap).
 * Overage batch: cadence resolved at startup from billing_settings.overage_billing_cadence_days.
 * Social publication status sweep: every 15 minutes (safety net behind Zernio webhooks).
 * Autopost sweep: every 5 minutes (SWEEP_CRON in autopost.service.ts) — materializes
 * due Autopilot slots, generates queued items, and publishes due approved items.
 */
export async function startCronJobs(): Promise<void> {
  cron.schedule("0 */6 * * *", async () => {
    console.log("[Cron] Trash sweep starting");
    try {
      const count = await runAndRecord("trash_sweep", "node-cron", () => runTrashSweep());
      if (count > 0) console.log(`[Cron] Trash sweep: ${count} post(s) trashed`);
    } catch (err) {
      captureException(err, { job: "trash_sweep", trigger: "node-cron" });
    }
  });

  cron.schedule("30 */6 * * *", async () => {
    console.log("[Cron] Purge sweep starting");
    try {
      const count = await runAndRecord("purge_sweep", "node-cron", () => runPurgeSweep());
      if (count > 0) console.log(`[Cron] Purge sweep: ${count} post(s) purged`);
    } catch (err) {
      captureException(err, { job: "purge_sweep", trigger: "node-cron" });
    }

    // cron_runs retention rides along with this existing 6-hourly job rather
    // than a dedicated sixth cron schedule. purgeOldCronRuns() never throws
    // (see cron-runs.service.ts), so no try/catch is needed on top here —
    // its failure is already non-fatal by construction.
    const deleted = await purgeOldCronRuns();
    if (deleted > 0) {
      console.log(`[Cron] cron_runs retention: purged ${deleted} row(s) older than 30d`);
    }

    try {
      const db = createAdminSupabase();
      const time = new Date().toISOString();
      const expired = await Promise.all(["mcp_authorizations", "mcp_codes", "mcp_connections"].map(table =>
        db.from(table).delete().lt("expires_at", time),
      ));
      for (const item of expired) if (item.error && item.error.code !== "PGRST205") throw item.error;
    } catch (error) {
      captureException(error, { job: "mcp_expired_connections", trigger: "node-cron" });
    }
  });

  cron.schedule("*/5 * * * *", async () => {
    try {
      await recoverGenerations();
    } catch (err) {
      captureException(err, { job: "generation_recovery" });
    }
    if (billingMode() !== "off") {
      try {
        const failed = await retryPendingRenewals(createAdminSupabase());
        if (failed) captureException(new Error("Pending renewals"), { failed });
      } catch (err) {
        captureException(err, { job: "renewal_recovery" });
      }
    }
    try {
      await processStorageCleanup();
    } catch (error) {
      captureException(error, { job: "post_storage_cleanup", trigger: "node-cron" });
    }
  });

  const overageCronExpr = await resolveOverageCronExpression();
  cron.schedule(overageCronExpr, async () => {
    if (overageBatchRunning) {
      console.log("[Cron] Overage batch skipped — previous run still in progress");
      // Currently-invisible-but-important: without this record, a stuck
      // previous run silently starves every subsequent tick with no trace.
      const skippedAt = new Date();
      void recordCronRun({
        job_name: "overage_batch",
        trigger: "node-cron",
        status: "skipped",
        started_at: skippedAt,
        finished_at: skippedAt,
        duration_ms: 0,
        error_message: "previous run still in progress",
      });
      return;
    }
    overageBatchRunning = true;
    console.log("[Cron] Overage batch starting");
    try {
      const result = await runAndRecord("overage_batch", "node-cron", () => runOverageBillingBatch());
      console.log(
        `[Cron] Overage batch: processed ${result.processed} user(s) (charged ${result.charged}, skipped ${result.skipped})`,
      );
    } catch (err) {
      captureException(err, { job: "overage_batch", trigger: "node-cron" });
    } finally {
      overageBatchRunning = false;
    }
  });

  cron.schedule("*/15 * * * *", async () => {
    console.log("[Cron] Social publication status sweep starting");
    try {
      const count = await runAndRecord("social_publication_status_sweep", "node-cron", () =>
        runPublicationStatusSweep(),
      );
      if (count > 0) console.log(`[Cron] Social publication status sweep: ${count} publication(s) refreshed`);
    } catch (err) {
      captureException(err, { job: "social_publication_status_sweep", trigger: "node-cron" });
    }
  });

  // Autopost (Autopilot) sweep — runAutoPostSweep() owns its own in-process
  // lock (autoPostSweepRunning in autopost.service.ts), so unlike the overage
  // batch above there is no lock var here: it's shared automatically with the
  // HTTP trigger path (POST /api/internal/autopost/sweep) within one process.
  cron.schedule(AUTOPOST_SWEEP_CRON, async () => {
    console.log("[Cron] Autopost sweep starting");
    try {
      const result = await runAndRecord("autopost_sweep", "node-cron", runAutopilotSweep);
      console.log(
        `[Cron] Autopost sweep: materialized=${result.materialized} generated=${result.generated} published=${result.published} failed=${result.failed}`,
      );
    } catch (err) {
      captureException(err, { job: "autopost_sweep", trigger: "node-cron" });
    }
  });

  console.log(
    `[Cron] Jobs registered: trash-sweep (every 6h), purge-sweep (every 6h +30m), overage-batch (${overageCronExpr}), social-publication-status-sweep (every 15m), autopost-sweep (${AUTOPOST_SWEEP_CRON})`,
  );
  // Returns at once while the SimulaGol workspace is missing or its champion trigger is off.
  cron.schedule("*/5 * * * *", async () => {
    try {
      await sweepEditorialChampions();
    } catch (err) {
      captureException(err, { job: "simulagol_editorial_sweep", trigger: "node-cron" });
    }
  });
}
