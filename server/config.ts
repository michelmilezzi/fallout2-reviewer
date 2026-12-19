import { readFileSync } from "node:fs";
import type { DbConfig } from "./db.ts";
import type { GitHubAuth } from "./repo/github.ts";
import { normalizePrivateKey } from "./private-key.ts";

const on = (value: string | undefined) => /^(1|true|yes|on)$/i.test(value ?? "");

function positive(value: string | undefined, fallback: number): number {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

function list(value: string | undefined): string[] {
  return (value ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
}

export interface Config {
  port: number;
  production: boolean;
  /** Public URL for the OAuth callback. Undefined: taken from each request (behind a proxy, X-Forwarded-Host/Proto). */
  baseUrl?: string;
  sessionSecret: string;
  /** GitHub logins allowed to sign in. They are the Overseers: full reviewers who merge on GitHub. */
  allowedLogins: string[];
  /** GitHub OAuth (Overseer sign-in). */
  oauth?: { clientId: string; clientSecret: string };
  /** Google sign-in for Contributors. Undefined: off (no GOOGLE_CLIENT_ID, or GOOGLE_SIGNIN=off). */
  google?: { clientId: string; clientSecret: string };
  /** "Continue as a Wanderer": browse without signing in (GUEST_MODE=on). */
  guestMode: boolean;
  /** Caps for Contributors (Google users). Overseers have none. */
  limits: { openPullRequests: number; filesPerPullRequest: number };
  /** Domain of the noreply commit address of Contributors (<login>@<domain>). Their real email is never published. */
  commitEmailDomain: string;
  /** Development only: sign in as this login without GitHub. */
  devLogin?: string;
  /** Google Analytics 4 measurement id (G-XXXXXXX). Undefined: no analytics at all. */
  gaMeasurementId?: string;
  /** MySQL connection; undefined in development means a throwaway local MySQL. */
  db?: DbConfig;
  content:
    // branch undefined = the repo's default branch (GitHub) or checked-out branch (local)
    | { kind: "github"; repo: string; branch?: string; auth: GitHubAuth }
    | { kind: "local"; path: string; branch?: string };
}

export function loadConfig(env = process.env): Config {
  const production = env.NODE_ENV === "production";
  const branch = env.CONTENT_BRANCH || undefined;

  let content: Config["content"];
  if (env.LOCAL_CONTENT_REPO) {
    content = { kind: "local", path: env.LOCAL_CONTENT_REPO, branch };
  } else if (env.CONTENT_REPO) {
    let auth: GitHubAuth;
    if (env.GITHUB_APP_ID) {
      const privateKey = env.GITHUB_APP_PRIVATE_KEY_FILE
        ? normalizePrivateKey(readFileSync(env.GITHUB_APP_PRIVATE_KEY_FILE, "utf8"), "GITHUB_APP_PRIVATE_KEY_FILE")
        : normalizePrivateKey(env.GITHUB_APP_PRIVATE_KEY ?? "");
      auth = { kind: "app", appId: env.GITHUB_APP_ID, privateKey, installationId: Number(env.GITHUB_APP_INSTALLATION_ID) };
    } else if (env.GITHUB_TOKEN) {
      auth = { kind: "token", token: env.GITHUB_TOKEN };
    } else {
      throw new Error("Set GITHUB_APP_ID (+ key and installation id) or GITHUB_TOKEN to write to CONTENT_REPO");
    }
    content = { kind: "github", repo: env.CONTENT_REPO, branch, auth };
  } else {
    throw new Error("Set CONTENT_REPO=owner/name (or LOCAL_CONTENT_REPO=/path/to/git/repo for development)");
  }

  const sessionSecret = env.SESSION_SECRET ?? "";
  if (production && sessionSecret.length < 32) throw new Error("SESSION_SECRET must be at least 32 characters");
  if (production && env.DEV_LOGIN) throw new Error("DEV_LOGIN is not allowed in production");

  let db: DbConfig | undefined;
  if (env.DB_HOST) {
    if (!env.DB_NAME || !env.DB_USER) throw new Error("Set DB_NAME and DB_USER (and DB_PASSWORD) along with DB_HOST");
    db = {
      host: env.DB_HOST,
      port: Number(env.DB_PORT) || 3306,
      database: env.DB_NAME,
      user: env.DB_USER,
      password: env.DB_PASSWORD ?? "",
      ssl: on(env.DB_SSL),
    };
  } else if (production) {
    throw new Error("Set DB_HOST, DB_PORT, DB_NAME, DB_USER and DB_PASSWORD for the MySQL database");
  }

  let gaMeasurementId: string | undefined = env.GA_MEASUREMENT_ID?.trim().toUpperCase() || undefined;
  if (gaMeasurementId && !/^G-[A-Z0-9]{4,20}$/.test(gaMeasurementId)) {
    console.warn(`GA_MEASUREMENT_ID "${gaMeasurementId}" is not a GA4 id like G-ABC123XYZ; analytics stays off`);
    gaMeasurementId = undefined;
  }

  const port = Number(env.PORT) || 3000;
  return {
    port,
    production,
    baseUrl: (env.BASE_URL || env.RENDER_EXTERNAL_URL || "").replace(/\/+$/, "") || undefined,
    sessionSecret: sessionSecret || "development-only-secret-change-me",
    allowedLogins: list(env.ALLOWED_LOGINS),
    oauth: env.GITHUB_CLIENT_ID ? { clientId: env.GITHUB_CLIENT_ID, clientSecret: env.GITHUB_CLIENT_SECRET ?? "" } : undefined,
    google:
      env.GOOGLE_CLIENT_ID && !/^(0|false|no|off)$/i.test(env.GOOGLE_SIGNIN ?? "")
        ? { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET ?? "" }
        : undefined,
    guestMode: on(env.GUEST_MODE),
    limits: {
      openPullRequests: positive(env.CONTRIBUTOR_MAX_OPEN_PRS, 1),
      filesPerPullRequest: positive(env.CONTRIBUTOR_MAX_FILES, 30),
    },
    commitEmailDomain: env.COMMIT_EMAIL_DOMAIN || "users.noreply.ludovico.invalid",
    devLogin: env.DEV_LOGIN || undefined,
    gaMeasurementId,
    db,
    content,
  };
}
