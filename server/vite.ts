import { type Express } from "express";
import { createServer as createViteServer, createLogger } from "vite";
import { type Server } from "http";
import viteConfig from "../vite.config.js";
import fs from "fs";
import path from "path";
import { nanoid } from "nanoid";
import { renderIndexHtml, shouldNoIndex } from "./index-template.js";
import { isKnownClientRoute } from "./frontend-routes.js";
import { previewBase } from "./lib/preview-base.js";

const viteLogger = createLogger();

export async function setupVite(server: Server, app: Express) {
  const base = previewBase();
  const serverOptions = {
    middlewareMode: true,
    hmr: { server, path: "/vite-hmr" },
    allowedHosts: true as const,
  };

  const vite = await createViteServer({
    ...viteConfig,
    configFile: false,
    base: `${base}/`,
    customLogger: {
      ...viteLogger,
      error: (msg, options) => {
        viteLogger.error(msg, options);
        process.exit(1);
      },
    },
    server: serverOptions,
    appType: "custom",
  });

  if (base) {
    app.use((req, _res, next) => {
      req.url = base + req.url;
      next();
    });
  }
  app.use(vite.middlewares);

  app.use(/.*/, async (req, res, next) => {
    const url = req.originalUrl;

    try {
      if (req.path.startsWith("/api/")) {
        return next();
      }

      if (req.path !== "/" && req.path !== "/index.html" && path.extname(req.path)) {
        return next();
      }

      if (!isKnownClientRoute(req.path)) {
        return res.redirect(302, "/");
      }

      const clientTemplate = path.resolve(
        import.meta.dirname,
        "..",
        "client",
        "index.html",
      );

      // always reload the index.html file from disk incase it changes
      let template = await fs.promises.readFile(clientTemplate, "utf-8");
      template = template.replace(
        `src="/src/main.tsx"`,
        `src="/src/main.tsx?v=${nanoid()}"`,
      );
      const page = await vite.transformIndexHtml(url, template);
      const html = await renderIndexHtml(page, req);

      if (shouldNoIndex(req.path)) {
        res.setHeader("X-Robots-Tag", "noindex, nofollow");
      }

      res.status(200).set({ "Content-Type": "text/html" }).end(html);
    } catch (e) {
      vite.ssrFixStacktrace(e as Error);
      next(e);
    }
  });
}
