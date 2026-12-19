// Sign-in. Three ways in, one per role:
// - GitHub (OAuth web flow of the GitHub App or an OAuth app), only for
//   ALLOWED_LOGINS: Overseers, who review and merge.
// - Google (OpenID Connect code flow with PKCE): Contributors, whose reviews
//   become suggestion pull requests that an Overseer merges.
// - "Continue as a Wanderer" (GUEST_MODE=on): read only, no account.
// Provider tokens are used once to read the profile and then dropped; the
// session is an HMAC-signed cookie holding the person's identity and role.

import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { NextFunction, Request, Response, Router } from "express";
import type { Config } from "./config.ts";
import type { Reviewer, Reviews } from "./reviews.ts";
import type { Role } from "./users.ts";

const COOKIE = "ludovico_session";
const STATE_COOKIE = "ludovico_oauth_state";
const GOOGLE_STATE_COOKIE = "ludovico_google_state";
const MAX_AGE_MS = 30 * 24 * 3600 * 1000;
const ROLES: Role[] = ["overseer", "contributor", "wanderer"];

export const GOOGLE_AUTHORIZE_URL = "https://accounts.google.com/o/oauth2/v2/auth";
export const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const GOOGLE_ISSUERS = ["https://accounts.google.com", "accounts.google.com"];

export const WANDERER: Reviewer = { login: "wanderer", name: "Wanderer", email: "", role: "wanderer", provider: "guest" };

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
  // Cookies from before roles existed carry none: those people sign in again.
  if (!ROLES.includes(data.role)) return;
  return { login: data.login, name: data.name, email: data.email, role: data.role, provider: data.provider };
}

export function currentUser(config: Config, req: Request): Reviewer | undefined {
  return decodeSession(config.sessionSecret, readCookie(req, COOKIE));
}

/** Anyone with a session, Wanderers included (read-only routes). */
export function requireUser(config: Config) {
  return (req: Request, res: Response, next: NextFunction) => {
    const user = currentUser(config, req);
    if (!user) return res.status(401).json({ error: "Sign in first" });
    res.locals.user = user;
    next();
  };
}

/** Signed-in Overseers and Contributors who are not banned (routes that write). */
export function requireMember(reviews: Reviews) {
  return (req: Request, res: Response, next: NextFunction) => {
    const user = res.locals.user as Reviewer;
    if (user.role === "wanderer") return res.status(403).json({ error: "Wanderers can read and keep drafts. Sign in with Google to submit." });
    if (user.role === "overseer") return next();
    reviews.users.isBanned(user.login).then(
      (banned) => (banned ? res.status(403).json({ error: "This account can no longer submit reviews." }) : next()),
      next,
    );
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

/** Which sign-in buttons the sign-in page shows. */
export function signInMethods(config: Config) {
  return { github: !!(config.oauth || config.devLogin), google: !!config.google, wanderer: config.guestMode };
}

function base64url(bytes: Buffer): string {
  return bytes.toString("base64url");
}

/** Claims of an ID token received straight from Google's token endpoint over TLS (no signature check needed then). */
function idTokenClaims(idToken: string | undefined): Record<string, unknown> | undefined {
  const payload = idToken?.split(".")[1];
  if (!payload) return;
  try {
    return JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  } catch {
    return;
  }
}

export function mountAuth(config: Config, router: Router, reviews: Reviews) {
  const signIn = (res: Response, reviewer: Reviewer) => {
    setCookie(config, res, COOKIE, encodeSession(config.sessionSecret, reviewer), MAX_AGE_MS);
    res.redirect("/");
  };

  router.get("/auth/login", (req, res) => {
    if (config.devLogin) {
      return signIn(res, {
        login: config.devLogin,
        name: config.devLogin,
        email: `${config.devLogin}@users.noreply.github.com`,
        role: "overseer",
        provider: "dev",
      });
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
    await reviews.users.upsert({ provider: "github", providerId: String(gh.id), login: gh.login, name: gh.name || gh.login, email: null, role: "overseer" });
    // GitHub's noreply address links commits to the account without exposing an email.
    signIn(res, {
      login: gh.login,
      name: gh.name || gh.login,
      email: `${gh.id}+${gh.login}@users.noreply.github.com`,
      role: "overseer",
      provider: "github",
    });
  });

  router.get("/auth/google", (req, res) => {
    if (!config.google) return res.status(404).send("Google sign-in is not enabled.");
    const state = base64url(randomBytes(16));
    const nonce = base64url(randomBytes(16));
    const verifier = base64url(randomBytes(32));
    const value = Buffer.from(JSON.stringify({ state, nonce, verifier })).toString("base64url");
    setCookie(config, res, GOOGLE_STATE_COOKIE, `${value}.${sign(config.sessionSecret, value)}`, 10 * 60 * 1000);
    const url = new URL(GOOGLE_AUTHORIZE_URL);
    url.searchParams.set("client_id", config.google.clientId);
    url.searchParams.set("redirect_uri", `${publicOrigin(config, req)}/auth/google/callback`);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("scope", "openid email profile");
    url.searchParams.set("state", state);
    url.searchParams.set("nonce", nonce);
    url.searchParams.set("code_challenge", base64url(createHash("sha256").update(verifier).digest()));
    url.searchParams.set("code_challenge_method", "S256");
    url.searchParams.set("prompt", "select_account");
    res.redirect(url.toString());
  });

  router.get("/auth/google/callback", async (req, res) => {
    const google = config.google;
    if (!google) return res.status(404).send("Google sign-in is not enabled.");
    const { code, state, error } = req.query as { code?: string; state?: string; error?: string };
    res.clearCookie(GOOGLE_STATE_COOKIE, { path: "/" });
    if (error) return res.redirect(303, "/"); // cancelled on Google's page

    const [value, mac] = (readCookie(req, GOOGLE_STATE_COOKIE) ?? "").split(".");
    const expected = value ? Buffer.from(sign(config.sessionSecret, value)) : Buffer.alloc(0);
    const saved =
      value && mac && expected.length === Buffer.from(mac).length && timingSafeEqual(expected, Buffer.from(mac))
        ? (JSON.parse(Buffer.from(value, "base64url").toString("utf8")) as { state: string; nonce: string; verifier: string })
        : undefined;
    if (!code || !state || !saved || saved.state !== state) return res.status(400).send("Sign-in failed: invalid state. Try again.");

    const tokenRes = await fetch(GOOGLE_TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: new URLSearchParams({
        code,
        client_id: google.clientId,
        client_secret: google.clientSecret,
        redirect_uri: `${publicOrigin(config, req)}/auth/google/callback`,
        grant_type: "authorization_code",
        code_verifier: saved.verifier,
      }),
    });
    const token = (await tokenRes.json().catch(() => ({}))) as { id_token?: string };
    const claims = idTokenClaims(token.id_token);
    if (
      !tokenRes.ok ||
      !claims ||
      !GOOGLE_ISSUERS.includes(claims.iss as string) ||
      claims.aud !== google.clientId ||
      typeof claims.exp !== "number" ||
      claims.exp * 1000 < Date.now() ||
      claims.nonce !== saved.nonce ||
      typeof claims.sub !== "string"
    ) {
      return res.status(400).send("Sign-in failed: Google did not confirm the account. Try again.");
    }
    if (claims.email_verified !== true) return res.status(403).send("Sign-in failed: verify your Google account's email first.");

    const email = typeof claims.email === "string" ? claims.email : null;
    const name = (typeof claims.name === "string" && claims.name.trim()) || email?.split("@")[0] || "Contributor";
    const user = await reviews.users.upsert({ provider: "google", providerId: claims.sub, name, email, role: "contributor" });
    if (user.banned) return res.status(403).send("This account can no longer sign in.");
    signIn(res, {
      login: user.login,
      name: user.name,
      // Commits use a noreply address: the real email stays private.
      email: `${user.login}@${config.commitEmailDomain}`,
      role: "contributor",
      provider: "google",
    });
  });

  router.post("/auth/guest", (req, res) => {
    if (!config.guestMode) return res.status(404).send("Wanderer mode is not enabled.");
    // Someone already signed in keeps their session.
    if (!currentUser(config, req)) setCookie(config, res, COOKIE, encodeSession(config.sessionSecret, WANDERER), MAX_AGE_MS);
    res.redirect(303, "/");
  });

  router.post("/auth/logout", (_req, res) => {
    res.clearCookie(COOKIE, { path: "/" });
    res.status(204).end();
  });
}
