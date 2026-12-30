export type AlertKind =
    | "cron_failed" | "cron_overdue" | "workspace_receipts" | "generation_jobs"
    | "legacy_cleanup" | "storage_cleanup" | "payments" | "overage_attempts" | "backup" | "restore";

export type AlertJob =
    | "trash_sweep" | "purge_sweep" | "overage_batch" | "social_publication_status_sweep" | "autopost_sweep";

export interface OperationalAlert {
    kind: AlertKind;
    severity: "warning" | "error";
    count?: number;
    since?: string;
    job?: AlertJob;
}

export interface RecoveryCheck {
    succeededAt: string;
    durationSeconds: number | null;
}

export interface OperationalAlertsResponse {
    checkedAt: string;
    alerts: OperationalAlert[];
    overageCronEnabled: boolean;
    recovery: Partial<Record<"backup" | "restore", RecoveryCheck>>;
}
