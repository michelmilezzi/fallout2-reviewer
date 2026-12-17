import express, { type NextFunction, type Request, type Response } from "express";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { currentUser, mountAuth, requireUser } from "./auth.ts";
import type { Config } from "./config.ts";
import { HttpError, type Reviewer, type Reviews } from "./reviews.ts";

type Handler = (req: Request, res: Response) => Promise<unknown>;
const wrap = (fn: Handler) => (req: Request, res: Response, next: NextFunction) => fn(req, res).catch(next);

export function createApp(config: Config, reviews: Reviews, webDir?: string) {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", 1);
  app.use(express.json({ limit: "2mb" }));

  const router = express.Router();
  mountAuth(config, router);

  router.get("/api/me", (req, res) => {
    const user = currentUser(config, req);
    res.json({ user: user ?? null });
  });

  const api = express.Router();
  api.use(requireUser(config));
  const user = (res: Response) => res.locals.user as Reviewer;

  api.get("/files", wrap(async (_req, res) => res.json(await reviews.listFiles(user(res).login))));
  // Files live in subfolders (dialog/ACBrahmn.msg), so the path is the rest of the URL.
  api.get("/file/*path", wrap(async (req, res) => res.json(await reviews.getFile(user(res).login, filePath(req)))));
  api.post("/session/files/*path", wrap(async (req, res) => res.json(await reviews.mark(user(res).login, filePath(req), req.body?.texts))));
  api.delete("/session/files/*path", wrap(async (req, res) => {
    await reviews.unmark(user(res).login, filePath(req));
    res.status(204).end();
  }));
  api.get("/session", wrap(async (_req, res) => res.json(await reviews.session(user(res).login))));
  api.post("/session/end", wrap(async (_req, res) => res.json(await reviews.endReview(user(res)))));
  api.get("/stats", wrap(async (_req, res) => res.json(await reviews.stats(user(res).login))));
  api.post("/sync", wrap(async (_req, res) => {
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
