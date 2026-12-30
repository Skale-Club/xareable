import { useQuery } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import type { AlertJob, AlertKind, OperationalAlertsResponse } from "@shared/operational-alerts";
import { Alert } from "@/components/ui/alert";
import { DetailList } from "@/components/ui/detail-list";
import { IconAction } from "@/components/ui/icon-action";
import { Panel } from "@/components/ui/panel";
import { LoadingState } from "@/components/ui/spinner";
import { useTranslation } from "@/hooks/useTranslation";
import { adminFetch } from "@/lib/admin";
import { dateLocale } from "@/lib/locale";

const labels: Record<AlertKind, string> = {
    cron_failed: "Scheduled job failed",
    cron_overdue: "Scheduled job overdue",
    workspace_receipts: "Delayed workspace publication receipts",
    generation_jobs: "Unreconciled generation jobs",
    legacy_cleanup: "Cleanup entries awaiting storage verification",
    storage_cleanup: "Overdue storage cleanup",
    payments: "Unprocessed payment events",
    overage_attempts: "Unsettled overage attempts",
    backup: "Backup overdue",
    restore: "Restore test overdue",
};

const jobLabels: Record<AlertJob, string> = {
    trash_sweep: "Move expired posts to trash",
    purge_sweep: "Purge expired trash",
    overage_batch: "Collect overage",
    social_publication_status_sweep: "Check publication status",
    autopost_sweep: "Run automatic publishing",
};

export function OperationalAlerts() {
    const { t, language } = useTranslation();
    const query = useQuery({
        queryKey: ["/api/admin/cron/alerts"],
        queryFn: () => adminFetch<OperationalAlertsResponse>("/api/admin/cron/alerts"),
        staleTime: 30_000,
        refetchInterval: 60_000,
        retry: 1,
    });
    const data = query.data;
    const date = (value: string) => new Date(value).toLocaleString(dateLocale(language), {
        dateStyle: "short", timeStyle: "short",
    });
    const recovery = data ? (["backup", "restore"] as const).flatMap(kind => {
        const check = data.recovery[kind];
        return check ? [{
            label: t(kind === "backup" ? "Last successful backup" : "Last successful restore test"),
            value: [date(check.succeededAt), check.durationSeconds === null ? null : check.durationSeconds + " s"]
                .filter(Boolean).join(" · "),
        }] : [];
    }) : [];

    return (
        <Panel title={t("Operational alerts")} actions={
            <IconAction icon={RefreshCw} label={t(query.isError ? "Retry" : "Refresh")}
                variant="outline" disabled={query.isFetching} onClick={() => void query.refetch()} />
        }>
            {query.isPending && <LoadingState />}
            {query.isError && <Alert variant="destructive">{t("Could not check operational alerts.")}</Alert>}
            {!query.isError && data && (
                <div className="space-y-3">
                    {data.alerts.length === 0 ? (
                        <p className="text-sm" role="status">{t("No active operational alerts.")}</p>
                    ) : (
                        <DetailList items={data.alerts.map(alert => ({
                            label: <span className={alert.severity === "error" ? "text-destructive" : "text-warning"}>
                                {t(labels[alert.kind])}{alert.job && <> · {t(jobLabels[alert.job])}</>}
                            </span>,
                            value: [
                                alert.count?.toLocaleString(dateLocale(language)),
                                alert.since && date(alert.since),
                            ].filter(Boolean).join(" · "),
                        }))} />
                    )}
                    {recovery.length > 0 && <DetailList items={recovery} />}
                    <p className="text-xs text-muted-foreground">
                        {t("Last checked")} {date(data.checkedAt)}
                        {!data.overageCronEnabled && <> · {t("Overage collection disabled")}</>}
                    </p>
                </div>
            )}
        </Panel>
    );
}
