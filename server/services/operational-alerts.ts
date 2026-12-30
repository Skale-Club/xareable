import { z } from "zod";
import type { OperationalAlert, OperationalAlertsResponse } from "../../shared/operational-alerts.js";
import { billingMode, canCollectOverage } from "../lib/billing-mode.js";
import { createAdminSupabase } from "../supabase.js";
import { CRON_JOB_NAMES, type CronJobName } from "./cron-runs.service.js";

const minute = 60_000;
const hour = 60 * minute;
const day = 24 * hour;
const expectedCadence: Record<CronJobName, number> = {
    autopost_sweep: 5 * minute,
    social_publication_status_sweep: 15 * minute,
    trash_sweep: 6 * hour,
    purge_sweep: 6 * hour,
    overage_batch: 7 * day,
};

const backlogKinds = [
    "workspace_receipts", "generation_jobs", "legacy_cleanup", "storage_cleanup", "payments", "overage_attempts",
] as const;
const date = z.string().datetime({ offset: true });
const recoveryCheck = z.object({ succeededAt: date, durationSeconds: z.number().int().nonnegative().nullable() });
const snapshotSchema = z.object({
    checkedAt: date,
    backlog: z.record(z.enum(backlogKinds), z.object({ count: z.number().int().positive(), oldest: date })),
    cron: z.record(z.enum(CRON_JOB_NAMES), z.object({
        status: z.enum(["ok", "error"]),
        startedAt: date,
        failed: z.number().nonnegative(),
    })),
    recovery: z.object({ backup: recoveryCheck.optional(), restore: recoveryCheck.optional() }),
    overageCadenceDays: z.union([z.literal(1), z.literal(7), z.literal(30)]),
});

type BillingStatus = { enabled: boolean; overageEnabled: boolean };

export function cronCadenceMs(job: CronJobName, overageDays = 7): number {
    if (job === "overage_batch" && (overageDays === 1 || overageDays === 30)) return overageDays * day;
    return expectedCadence[job];
}

export function buildOperationalAlerts(input: unknown, billing: BillingStatus): OperationalAlertsResponse {
    const { checkedAt, backlog, cron, recovery, overageCadenceDays } = snapshotSchema.parse(input);
    const checked = Date.parse(checkedAt);
    const alerts: OperationalAlert[] = [];

    for (const job of CRON_JOB_NAMES) {
        if (job === "overage_batch" && !billing.overageEnabled) continue;
        const run = cron[job];
        if (run?.status === "error" || (run?.failed ?? 0) > 0) {
            alerts.push({
                kind: "cron_failed", severity: "error", job, since: run?.startedAt,
                ...(run && run.failed > 0 ? { count: run.failed } : {}),
            });
        }
        if (!run || checked - Date.parse(run.startedAt) > 2 * cronCadenceMs(job, overageCadenceDays)) {
            alerts.push({ kind: "cron_overdue", severity: "error", job, since: run?.startedAt });
        }
    }

    for (const kind of backlogKinds) {
        if (!billing.enabled && (kind === "payments" || kind === "overage_attempts")) continue;
        if (backlog[kind]) {
            alerts.push({ kind, severity: "warning", count: backlog[kind].count, since: backlog[kind].oldest });
        }
    }

    for (const [kind, maxAge] of [["backup", 36 * hour], ["restore", 8 * day]] as const) {
        const check = recovery[kind];
        if (!check || checked - Date.parse(check.succeededAt) > maxAge) {
            alerts.push({ kind, severity: kind === "backup" ? "error" : "warning", since: check?.succeededAt });
        }
    }

    return { checkedAt, alerts, overageCronEnabled: billing.overageEnabled, recovery };
}

export async function getOperationalAlerts(): Promise<OperationalAlertsResponse> {
    const enabled = billingMode() !== "off";
    const { data, error } = await createAdminSupabase().rpc("operational_alert_snapshot", {
        p_billing_enabled: enabled,
    });
    if (error) throw error;
    return buildOperationalAlerts(data, { enabled, overageEnabled: canCollectOverage() });
}
