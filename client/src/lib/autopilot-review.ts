/** Only call with a successfully loaded list; an unavailable list is not an empty one. */
export function connectedIds(selected: readonly string[], accounts: readonly { id: string }[]) {
  const available = new Set(accounts.map(account => account.id));
  return selected.filter(id => available.has(id));
}

/** Include the offset as well as the track zone: a time can occur twice on a DST transition. */
export function scheduledTime(instant: string, language: string, zone = "UTC") {
  const date = new Date(instant);
  if (!Number.isFinite(date.getTime())) return instant;
  try {
    const local = date.toLocaleString(language, {
      timeZone: zone, timeZoneName: "shortOffset", year: "numeric", month: "short", day: "numeric",
      hour: "2-digit", minute: "2-digit",
    });
    return `${local} · ${zone}`;
  } catch {
    return date.toUTCString();
  }
}

// An already-due post can fail during publication even when the approval request succeeded.
export function reviewFailure(response: unknown) {
  if (!response || typeof response !== "object") return;
  const item = "item" in response ? response.item : response;
  if (!item || typeof item !== "object" || !("status" in item)) return;
  const { status } = item;
  const message = "error_message" in item && typeof item.error_message === "string" ? item.error_message : "";
  // Personal Autopilot records mixed platform results as published with a warning.
  if (status === "published" && message) return { status: "partial", message } as const;
  if (status === "failed" || status === "partial" || status === "unknown") {
    return { status, message } as const;
  }
}
