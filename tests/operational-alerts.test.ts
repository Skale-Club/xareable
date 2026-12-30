import assert from "node:assert/strict";
import { test } from "node:test";
import { buildOperationalAlerts } from "../server/services/operational-alerts.js";

const checkedAt = "2026-12-30T16:00:00.000Z";
const recent = "2026-12-30T15:55:00.000Z";
const earlier = "2026-12-29T10:00:00.000Z";
const healthyRun = { status: "ok", startedAt: recent, failed: 0 };
const healthy = {
    checkedAt,
    backlog: {},
    cron: {
        trash_sweep: healthyRun, purge_sweep: healthyRun, social_publication_status_sweep: healthyRun,
        autopost_sweep: healthyRun, overage_batch: healthyRun,
    },
    recovery: {
        backup: { succeededAt: recent, durationSeconds: 28 },
        restore: { succeededAt: recent, durationSeconds: 72 },
    },
    overageCadenceDays: 1,
};

test("operational alerts flag partial failures, missed or missing jobs, backlogs and recovery age", () => {
    const backlog = Object.fromEntries([
        "workspace_receipts", "generation_jobs", "legacy_cleanup", "storage_cleanup", "payments", "overage_attempts",
    ].map(kind => [kind, { count: 2, oldest: earlier }]));
    const report = buildOperationalAlerts({
        ...healthy,
        backlog,
        cron: {
            autopost_sweep: { status: "error", startedAt: earlier, failed: 1 },
            trash_sweep: healthyRun,
            purge_sweep: healthyRun,
            social_publication_status_sweep: healthyRun,
            overage_batch: { ...healthyRun, startedAt: "2026-12-27T10:00:00.000Z" },
        },
        recovery: { backup: { succeededAt: "2026-12-28T00:00:00.000Z", durationSeconds: 53 } },
    }, { enabled: true, overageEnabled: true });
    assert.deepEqual(report.alerts.map(alert => alert.kind), [
        "cron_overdue", "cron_failed", "cron_overdue", ...Object.keys(backlog), "backup", "restore",
    ]);
    assert.deepEqual(report.alerts.find(alert => alert.kind === "cron_failed"), {
        kind: "cron_failed", severity: "error", job: "autopost_sweep", since: earlier, count: 1,
    });
    assert.equal(report.recovery.backup?.durationSeconds, 53);

    const missing = buildOperationalAlerts({ ...healthy, cron: {} }, { enabled: true, overageEnabled: true });
    assert.equal(missing.alerts.filter(alert => alert.kind === "cron_overdue").length, 5);
});

test("disabled billing suppresses the overage cron and financial queue alerts", () => {
    const { overage_batch, ...cron } = healthy.cron;
    const report = buildOperationalAlerts({
        ...healthy,
        cron,
        backlog: { payments: { count: 2, oldest: earlier }, overage_attempts: { count: 1, oldest: earlier } },
    }, { enabled: false, overageEnabled: false });
    assert.deepEqual(report.alerts, []);
    assert.equal(report.overageCronEnabled, false);
});

test("missing or malformed alert data cannot be presented as successful", () => {
    assert.throws(() => buildOperationalAlerts(null, { enabled: false, overageEnabled: false }));
});
