import type { RequestHandler } from "express";

/**
 * The home lab shows every project on one address, each under its own path
 * (https://preview.skale.club/xareable/). PREVIEW_BASE=/xareable turns that on in development.
 */
export function previewBase(env: NodeJS.ProcessEnv = process.env): string {
  if (env.NODE_ENV === "production") return "";
  return /^\/[a-z0-9-]+$/.test(env.PREVIEW_BASE ?? "") ? env.PREVIEW_BASE! : "";
}

/** Mount first: the routes keep their usual addresses and never see the prefix. */
export function stripPreviewBase(base: string): RequestHandler {
  return (req, res, next) => {
    if (req.url === base || req.url.startsWith(`${base}/`) || req.url.startsWith(`${base}?`)) {
      const rest = req.url.slice(base.length);
      req.url = req.originalUrl = rest.startsWith("/") ? rest : `/${rest}`;
    } else if (req.headers["sec-fetch-mode"] === "navigate") {
      return res.redirect(307, base + req.url);
    }
    next();
  };
}
