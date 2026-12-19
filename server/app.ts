import express, { type NextFunction, type Request, type Response } from "express";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { currentUser, mountAuth, requireMember, requireUser, signInMethods } from "./auth.ts";
import type { Config } from "./config.ts";
import { privacyPage } from "./privacy.ts";
import { rateLimit } from "./rate-limit.ts";
import { HttpError, type Reviewer, type Reviews } from "./reviews.ts";

type Handler = (req: Request, res: Response) => Promise<unknown>;
const wrap = (fn: Handler) => (req: Request, res: Response, next: NextFunction) => fn(req, res).catch(next);

export function createApp(config: Config, reviews: Reviews, webDir?: string) {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", 1);
  app.use(express.json({ limit: "2mb" }));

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
  router.get("/privacy", (_req, res) => res.type("html").send(privacyPage(config)));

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
    app.use(express.static(webDir));
    app.get("/{*rest}", (_req, res) => res.sendFile(join(webDir, "index.html")));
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
