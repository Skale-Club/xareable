const EXACT_CLIENT_ROUTES = new Set([
  "/",
  "/index.html",
  "/privacy",
  "/terms",
  "/login",
  "/mcp/authorize",
  "/dashboard",
  "/posts",
  "/trash",
  "/autopilot",
  "/simulagol",
  "/settings",
  "/workspaces",
  "/workspace-settings",
  "/admin",
  "/affiliate",
  "/credits",
  "/billing",
  "/onboarding",
]);

export function isKnownClientRoute(pathname: string) {
  if (EXACT_CLIENT_ROUTES.has(pathname)) {
    return true;
  }

  // Matches /admin/:tab from AppRouter.
  return /^\/admin\/[^/]+$/.test(pathname);
}

