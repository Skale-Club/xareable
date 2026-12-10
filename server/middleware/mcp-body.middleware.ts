import { json, urlencoded, type RequestHandler } from "express";

const protocolJson = json({ limit: "7mb" });
const oauthJson = json({ limit: "16kb" });
const oauthForm = urlencoded({ extended: false, limit: "16kb" });

// Run before the application's larger JSON parser, which also serves other
// upload endpoints. Leave its body capture intact for webhook verification.
export const mcpBodyLimits: RequestHandler = (req, res, next) => {
  const path = req.path.toLowerCase().replace(/\/+$/, "");
  if (path === "/api/mcp") return protocolJson(req, res, next);
  if (!path.startsWith("/api/mcp/")) return next();
  if (req.is("application/x-www-form-urlencoded")) return oauthForm(req, res, next);
  return oauthJson(req, res, next);
};
