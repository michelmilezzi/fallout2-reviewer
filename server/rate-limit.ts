// A small fixed-window rate limit per client address, kept in memory. The app
// runs as one process, so this is enough to slow down scripted abuse of sign-in
// and of the write routes without another dependency. req.ip is the client's
// address as the proxy in front reports it ("trust proxy" is set in app.ts).

import type { NextFunction, Request, Response } from "express";

export function rateLimit(name: string, max: number, windowMs: number) {
  const hits = new Map<string, { count: number; reset: number }>();
  const sweep = setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of hits) if (entry.reset <= now) hits.delete(key);
  }, windowMs);
  sweep.unref();

  return (req: Request, res: Response, next: NextFunction) => {
    const now = Date.now();
    const key = req.ip ?? "unknown";
    let entry = hits.get(key);
    if (!entry || entry.reset <= now) {
      entry = { count: 0, reset: now + windowMs };
      hits.set(key, entry);
    }
    entry.count++;
    if (entry.count > max) {
      res.setHeader("Retry-After", String(Math.ceil((entry.reset - now) / 1000)));
      return res.status(429).json({ error: `Too many ${name} requests. Try again in a few minutes.` });
    }
    next();
  };
}
