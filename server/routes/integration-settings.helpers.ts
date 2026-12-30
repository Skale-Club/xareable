export function safeTrimmed(value: unknown): string | null {
    const normalized = String(value ?? "").trim();
    return normalized.length > 0 ? normalized : null;
}

export function applyEnabledAtUpdate(
    updateData: Record<string, unknown>,
    existing: Record<string, unknown> | null,
    enabled: boolean | undefined,
): void {
    if (typeof enabled !== "boolean") return;
    if (enabled) {
        updateData.enabled_at = existing?.enabled_at || new Date().toISOString();
    } else {
        updateData.enabled_at = null;
    }
}

export function toConnectionStatus(configured: boolean, enabled: boolean): "connected" | "disconnected" | "not_configured" {
    if (!configured) return "not_configured";
    return enabled ? "connected" : "disconnected";
}
