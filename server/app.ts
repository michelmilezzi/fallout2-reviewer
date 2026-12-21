import express, { type NextFunction, type Request, type Response } from "express";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { currentUser, mountAuth, publicOrigin, requireMember, requireUser, signInMethods } from "./auth.ts";
import type { Config } from "./config.ts";
import type { DownloadCounter } from "./downloads.ts";
import { privacyPage } from "./privacy.ts";
import { rateLimit } from "./rate-limit.ts";
import type { StarCounter } from "./stars.ts";
import { isPublicPath as isPublic, renderIndex, robotsTxt, sitemapXml } from "./seo.ts";
import { HttpError, type Reviewer, type Reviews } from "./reviews.ts";

type Handler = (req: Request, res: Response) => Promise<unknown>;
const wrap = (fn: Handler) => (req: Request, res: Response, next: NextFunction) => fn(req, res).catch(next);

export function createApp(config: Config, reviews: Reviews, webDir?: string, downloads?: DownloadCounter, stars?: StarCounter) {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", 1);
  app.use(express.json({ limit: "2mb" }));

  // Search engines: only / and /privacy are public (see server/seo.ts).
  app.get("/robots.txt", (req, res) => res.type("text/plain").send(robotsTxt(publicOrigin(config, req))));
  app.get("/sitemap.xml", (req, res) => res.type("application/xml").send(sitemapXml(publicOrigin(config, req))));
  app.use(["/api", "/auth"], (_req, res, next) => {
    res.set("X-Robots-Tag", "noindex, nofollow");
    next();
  });

  const router = express.Router();
  // Per client address: sign-in attempts, writes, and everything else.
  const writeLimit = rateLimit("save", 120, 10 * 60_000);
  router.use("/auth", rateLimit("sign-in", 30, 10 * 60_000));
  router.use("/api", (req, res, next) => (req.method === "GET" ? next() : writeLimit(req, res, next)), rateLimit("API", 600, 10 * 60_000));
  mountAuth(config, router, reviews);

  router.get("/api/me", (req, res) => {
    const user = currentUser(config, req);
    res.json({ user: user ? { login: user.login, name: user.name, role: user.role } : null, signIn: signInMethods(config) });
  });
  // Public: release download counts from GitHub (null when the content repo is local).
  router.get("/api/downloads", wrap(async (_req, res) => res.json(downloads ? await downloads.get() : null)));
  // Public: the "star on GitHub" links, with cached counts (stars: null when unknown).
  router.get("/api/stars", wrap(async (_req, res) => res.json(stars ? await stars.get() : [])));
  router.get("/privacy", (req, res) => res.type("html").send(privacyPage(config, publicOrigin(config, req))));

  const api = express.Router();
  api.use(requireUser(config));
  const member = requireMember(reviews);
  const user = (res: Response) => res.locals.user as Reviewer;
  const limits = (res: Response) => (user(res).role === "overseer" ? undefined : config.limits);

  api.get("/files", wrap(async (_req, res) => res.json(await reviews.listFiles(user(res).login))));
  // Files live in subfolders (dialog/ACBrahmn.msg), so the path is the rest of the URL.
  api.get("/file/*path", wrap(async (req, res) => res.json(await reviews.getFile(user(res).login, filePath(req)))));
  api.post("/session/files/*path", member, wrap(async (req, res) => res.json(await reviews.mark(user(res).login, filePath(req), req.body?.texts, limits(res)))));
  api.delete("/session/files/*path", member, wrap(async (req, res) => {
    await reviews.unmark(user(res).login, filePath(req));
    res.status(204).end();
  }));
  api.get("/session", wrap(async (_req, res) => res.json(await reviews.session(user(res).login))));
  api.post("/session/end", member, wrap(async (_req, res) => res.json(await reviews.endReview(user(res), limits(res)))));
  api.get("/stats", wrap(async (_req, res) => res.json(await reviews.stats(user(res).login))));
  api.post("/sync", member, wrap(async (_req, res) => {
    await reviews.sync();
    res.json(await reviews.stats(user(res).login));
  }));
  router.use("/api", api);
  app.use(router);

  if (webDir && existsSync(webDir)) {
    // index: false so / also goes through renderIndex, which adds the SEO tags and the analytics id.
    app.use(express.static(webDir, { index: false }));
    const indexFile = join(webDir, "index.html");
    app.get("/{*rest}", (req, res) => {
      if (!isPublic(req.path)) res.set("X-Robots-Tag", "noindex, nofollow");
      res.set("Cache-Control", "no-cache");
      res.type("html").send(renderIndex(readFileSync(indexFile, "utf8"), publicOrigin(config, req), req.path, config.gaMeasurementId));
    });
  }

  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    const status = err instanceof HttpError ? err.status : 500;
    if (status === 500) console.error(err);
    res.status(status).json({ error: err.message });
  });
  return app;
}

function filePath(req: Request): string {
  const parts = req.params.path as unknown as string[];
  return parts.join("/");
}
