const KEY = "xareable_mcp_google_return";
const consentPath = /^\/mcp\/authorize\?request=[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

export function rememberMcpGoogleReturn(path: string): boolean {
  if (!consentPath.test(path)) return false;
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ path, expiresAt: Date.now() + 15 * 60_000 }));
    return true;
  } catch {
    return false;
  }
}

export function clearMcpGoogleReturn() {
  try { sessionStorage.removeItem(KEY); } catch { /* storage may be unavailable */ }
}

export function takeMcpGoogleReturn(): string | null {
  try {
    const value = sessionStorage.getItem(KEY);
    sessionStorage.removeItem(KEY);
    if (!value) return null;
    const { path, expiresAt } = JSON.parse(value);
    return typeof path === "string" && consentPath.test(path) && typeof expiresAt === "number" && expiresAt > Date.now()
      ? path : null;
  } catch {
    return null;
  }
}
