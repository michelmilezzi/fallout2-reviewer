// Sign in with GitHub (OAuth web flow of the GitHub App or an OAuth app).
// The GitHub token is used once to read the profile and then dropped; the
// session is an HMAC-signed cookie holding the reviewer's identity.

import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { NextFunction, Request, Response, Router } from "express";
import type { Config } from "./config.ts";
import type { Reviewer } from "./reviews.ts";

const COOKIE = "ludovico_session";
const STATE_COOKIE = "ludovico_oauth_state";
const MAX_AGE_MS = 30 * 24 * 3600 * 1000;

function sign(secret: string, value: string): string {
  return createHmac("sha256", secret).update(value).digest("base64url");
}

function readCookie(req: Request, name: string): string | undefined {
  const header = req.headers.cookie ?? "";
  for (const part of header.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return decodeURIComponent(v.join("="));
  }
}

export function encodeSession(secret: string, reviewer: Reviewer): string {
  const payload = Buffer.from(JSON.stringify({ ...reviewer, exp: Date.now() + MAX_AGE_MS })).toString("base64url");
  return `${payload}.${sign(secret, payload)}`;
}

export function decodeSession(secret: string, value: string | undefined): Reviewer | undefined {
  if (!value) return;
  const [payload, mac] = value.split(".");
  if (!payload || !mac) return;
  const expected = Buffer.from(sign(secret, payload));
  const given = Buffer.from(mac);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return;
  const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  if (typeof data.exp !== "number" || data.exp < Date.now()) return;
  return { login: data.login, name: data.name, email: data.email };
}

export function currentUser(config: Config, req: Request): Reviewer | undefined {
  return decodeSession(config.sessionSecret, readCookie(req, COOKIE));
}

export function requireUser(config: Config) {
  return (req: Request, res: Response, next: NextFunction) => {
    const user = currentUser(config, req);
    if (!user) return res.status(401).json({ error: "Sign in first" });
    res.locals.user = user;
    next();
  };
}

function setCookie(config: Config, res: Response, name: string, value: string, maxAgeMs: number) {
  res.cookie(name, value, { httpOnly: true, sameSite: "lax", secure: config.production, maxAge: maxAgeMs, path: "/" });
}

/**
 * The app's public origin: BASE_URL when set, otherwise the address the
 * browser used, as the proxy in front of the app reports it
 * (X-Forwarded-Proto and X-Forwarded-Host, trusted via "trust proxy").
 * Hosts that answer on several domains then work on each of them. A wrong
 * Host header cannot redirect anywhere useful: GitHub only accepts the
 * callback URLs registered in the app.
 */
export function publicOrigin(config: Config, req: Request): string {
  if (config.baseUrl) return config.baseUrl;
  const host = req.host ?? `localhost:${config.port}`;
  const local = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host);
  // A production proxy that terminates TLS without saying so still serves https.
  const proto = config.production && !local ? "https" : req.protocol;
  return `${proto}://${host}`;
}

export function mountAuth(config: Config, router: Router) {
  const signIn = (res: Response, reviewer: Reviewer) => {
    setCookie(config, res, COOKIE, encodeSession(config.sessionSecret, reviewer), MAX_AGE_MS);
    res.redirect("/");
  };

  router.get("/auth/login", (req, res) => {
    if (config.devLogin) {
      return signIn(res, { login: config.devLogin, name: config.devLogin, email: `${config.devLogin}@users.noreply.github.com` });
    }
    if (!config.oauth) return res.status(500).send("GitHub sign-in is not configured (GITHUB_CLIENT_ID)");
    const state = randomBytes(16).toString("hex");
    setCookie(config, res, STATE_COOKIE, state, 10 * 60 * 1000);
    const url = new URL("https://github.com/login/oauth/authorize");
    url.searchParams.set("client_id", config.oauth.clientId);
    url.searchParams.set("redirect_uri", `${publicOrigin(config, req)}/auth/callback`);
    url.searchParams.set("state", state);
    res.redirect(url.toString());
  });

  router.get("/auth/callback", async (req, res) => {
    const { code, state } = req.query as { code?: string; state?: string };
    if (!config.oauth || !code || !state || state !== readCookie(req, STATE_COOKIE)) {
      return res.status(400).send("Sign-in failed: invalid state. Try again.");
    }
    res.clearCookie(STATE_COOKIE, { path: "/" });
    const tokenRes = await fetch("https://github.com/login/oauth/access_token", {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify({ client_id: config.oauth.clientId, client_secret: config.oauth.clientSecret, code }),
    });
    const token = (await tokenRes.json()) as { access_token?: string };
    if (!token.access_token) return res.status(400).send("Sign-in failed: GitHub did not return a token.");
    const userRes = await fetch("https://api.github.com/user", {
      headers: { Authorization: `Bearer ${token.access_token}`, Accept: "application/vnd.github+json", "User-Agent": "ludovico" },
    });
    const gh = (await userRes.json()) as { id: number; login: string; name: string | null };
    if (!config.allowedLogins.includes(gh.login.toLowerCase())) {
      return res.status(403).send(`${gh.login} is not allowed to review. Ask the project owner to add you to ALLOWED_LOGINS.`);
    }
    // GitHub's noreply address links commits to the account without exposing an email.
    signIn(res, { login: gh.login, name: gh.name || gh.login, email: `${gh.id}+${gh.login}@users.noreply.github.com` });
  });

  router.post("/auth/logout", (_req, res) => {
    res.clearCookie(COOKIE, { path: "/" });
    res.status(204).end();
  });
}
