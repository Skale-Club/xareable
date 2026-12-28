/** Empty in production; "/xareable" when the home lab preview serves the app under a path. */
export const APP_BASE = import.meta.env.BASE_URL.replace(/\/$/, "");

/** The current address without the preview path. */
export function appPath(): string {
  return window.location.pathname.slice(APP_BASE.length) || "/";
}
