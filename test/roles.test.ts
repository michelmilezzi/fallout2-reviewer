// Google sign-in (Contributors), Wanderer mode and Contributor limits, through
// the HTTP API with a local git repo and a stand-in for Google's token endpoint.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { createApp } from "../server/app.ts";
import { encodeSession, GOOGLE_TOKEN_URL } from "../server/auth.ts";
import { loadConfig } from "../server/config.ts";
import { openDb, startEphemeralMysql, type Db } from "../server/db.ts";
import { LocalGitRepo } from "../server/repo/local.ts";
import { publicName, Reviews } from "../server/reviews.ts";
import { encodeCp1252 } from "../shared/codec.ts";

const CLIENT_ID = "test-client.apps.googleusercontent.com";
const SECRET = "s".repeat(32);

let dir: string;
let db: Db;
let stopMysql: () => Promise<void>;
let base: string;
let server: ReturnType<ReturnType<typeof createApp>["listen"]>;
const realFetch = globalThis.fetch;
/** Claims the fake Google token endpoint puts in the next ID token (nonce is filled in from the request). */
let nextClaims: Record<string, unknown> = {};
let lastTokenRequest: URLSearchParams | undefined;
const git = (...args: string[]) => execFileSync("git", args, { cwd: dir }).toString().trim();

async function call(method: string, path: string, cookie = "", body?: unknown) {
  const res = await realFetch(base + path, {
    method,
    headers: { cookie, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: "manual",
  });
  const text = await res.text();
  const json = res.headers.get("content-type")?.includes("json");
  return { status: res.status, body: json ? JSON.parse(text) : text, headers: res.headers };
}

const cookieOf = (res: { headers: Headers }, name: string) =>
  res.headers.getSetCookie().find((c) => c.startsWith(`${name}=`))?.split(";")[0] ?? "";

/** Runs the whole Google sign-in and returns the session cookie (or the failed callback). */
async function googleSignIn(claims: Record<string, unknown>) {
  const start = await call("GET", "/auth/google");
  assert.equal(start.status, 302);
  const url = new URL(start.headers.get("location")!);
  nextClaims = { ...claims, nonce: url.searchParams.get("nonce") };
  const callback = await call(
    "GET",
    `/auth/google/callback?code=abc&state=${url.searchParams.get("state")}`,
    cookieOf(start, "ludovico_google_state"),
  );
  return { callback, cookie: cookieOf(callback, "ludovico_session"), url };
}

const claims = (sub: string, extra: Record<string, unknown> = {}) => ({
  iss: "https://accounts.google.com",
  aud: CLIENT_ID,
  exp: Math.floor(Date.now() / 1000) + 3600,
  sub,
  email: `${sub}@example.com`,
  email_verified: true,
  name: "Ana Souza",
  ...extra,
});

before(async () => {
  dir = mkdtempSync(join(tmpdir(), "ludovico-roles-"));
  for (const [path, content] of Object.entries({
    "original/cuts/A.TXT": "1:One.\r\n",
    "translated/cuts/A.TXT": "1:Um.\r\n",
    "original/cuts/B.TXT": "1:Two.\r\n",
    "translated/cuts/B.TXT": "1:Dois.\r\n",
  })) {
    mkdirSync(join(dir, path, ".."), { recursive: true });
    writeFileSync(join(dir, path), encodeCp1252(content));
  }
  git("init", "-q", "-b", "main");
  git("add", ".");
  git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "seed");

  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    if (String(input) !== GOOGLE_TOKEN_URL) return realFetch(input, init);
    lastTokenRequest = new URLSearchParams(String(init?.body));
    const payload = Buffer.from(JSON.stringify(nextClaims)).toString("base64url");
    return Response.json({ access_token: "x", id_token: `e30.${payload}.sig` });
  }) as typeof fetch;

  const config = loadConfig({
    LOCAL_CONTENT_REPO: dir,
    SESSION_SECRET: SECRET,
    GOOGLE_CLIENT_ID: CLIENT_ID,
    GOOGLE_CLIENT_SECRET: "google-secret",
    GUEST_MODE: "on",
    CONTRIBUTOR_MAX_FILES: "1",
    COMMIT_EMAIL_DOMAIN: "noreply.example.test",
  });
  const mysql = await startEphemeralMysql();
  stopMysql = mysql.stop;
  db = await openDb(mysql.config);
  server = createApp(config, new Reviews(new LocalGitRepo(dir), db)).listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  globalThis.fetch = realFetch;
  server.close();
  await db.close();
  await stopMysql();
});

test("the sign-in page learns which methods are on", async () => {
  const me = (await call("GET", "/api/me")).body;
  assert.equal(me.user, null);
  assert.deepEqual(me.signIn, { github: false, google: true, wanderer: true });
  assert.match((await call("GET", "/privacy")).body, /email address is never published/);
});

test("a Wanderer can read but not write", async () => {
  const guest = await call("POST", "/auth/guest");
  assert.equal(guest.status, 303);
  const cookie = cookieOf(guest, "ludovico_session");
  assert.equal((await call("GET", "/api/me", cookie)).body.user.role, "wanderer");
  assert.equal((await call("GET", "/api/files", cookie)).body.length, 2);
  assert.equal((await call("GET", "/api/file/cuts/A.TXT", cookie)).status, 200);
  assert.equal((await call("GET", "/api/stats", cookie)).status, 200);
  assert.equal((await call("POST", "/api/session/files/cuts/A.TXT", cookie, { texts: ["Uno."] })).status, 403);
  assert.equal((await call("POST", "/api/session/end", cookie)).status, 403);
  assert.equal((await call("POST", "/api/sync", cookie)).status, 403);
  assert.equal((await db.query("select * from users")).length, 0, "Wanderers leave no trace in the database");
});

test("Google sign-in uses PKCE and checks state, nonce and audience", async () => {
  const start = await call("GET", "/auth/google");
  const url = new URL(start.headers.get("location")!);
  assert.equal(url.origin + url.pathname, "https://accounts.google.com/o/oauth2/v2/auth");
  assert.equal(url.searchParams.get("scope"), "openid email profile");
  assert.equal(url.searchParams.get("code_challenge_method"), "S256");
  assert.match(url.searchParams.get("redirect_uri")!, /\/auth\/google\/callback$/);

  const badState = await call("GET", `/auth/google/callback?code=abc&state=nope`, cookieOf(start, "ludovico_google_state"));
  assert.equal(badState.status, 400);

  const wrongAudience = await googleSignIn(claims("111", { aud: "someone-else" }));
  assert.equal(wrongAudience.callback.status, 400);
  assert.equal(wrongAudience.cookie, "");
  const unverified = await googleSignIn(claims("111", { email_verified: false }));
  assert.equal(unverified.callback.status, 403);

  const { callback, cookie, url: authUrl } = await googleSignIn(claims("111"));
  assert.equal(callback.status, 302);
  assert.equal(lastTokenRequest?.get("grant_type"), "authorization_code");
  assert.ok(lastTokenRequest?.get("code_verifier"), "sends the PKCE verifier");
  assert.equal(lastTokenRequest?.get("redirect_uri"), authUrl.searchParams.get("redirect_uri"));
  const me = (await call("GET", "/api/me", cookie)).body.user;
  assert.deepEqual(me, { login: "g_1", name: "Ana Souza", role: "contributor" });
  const [row] = await db.query<{ email: string; provider_id: string }>("select * from users where login = 'g_1'");
  assert.equal(row.email, "111@example.com");
  assert.equal(row.provider_id, "111");
});

test("a Contributor's review becomes a suggestion pull request, within the caps", async () => {
  const { cookie } = await googleSignIn(claims("111"));
  assert.equal((await call("POST", "/api/session/files/cuts/A.TXT", cookie, { texts: ["Uno."] })).status, 200);
  const second = await call("POST", "/api/session/files/cuts/B.TXT", cookie, { texts: ["Duo."] });
  assert.equal(second.status, 409, "CONTRIBUTOR_MAX_FILES=1");
  assert.equal((await call("POST", "/api/session/files/cuts/A.TXT", cookie, { texts: ["Um!"] })).status, 200, "the same file can be saved again");

  const end = await call("POST", "/api/session/end", cookie);
  assert.equal(end.status, 200, JSON.stringify(end.body));
  const branch = git("branch", "--list", "review/*", "--format=%(refname:short)");
  assert.match(branch, /^review\/g_1\/\d{8}-\d{6}$/);
  assert.equal(git("log", "-1", "--format=%an <%ae>", branch), "Ana Souza <g_1@noreply.example.test>");
  const pulls = JSON.parse(readFileSync(join(dir, ".git", "ludovico-pulls.json"), "utf8"));
  assert.equal(pulls[0].title, "Suggestion by Ana Souza: 1 file");
  assert.doesNotMatch(git("log", "-1", "--format=%B", branch), /example\.com/, "the real email is never published");

  // One open pull request at a time.
  assert.equal((await call("POST", "/api/session/files/cuts/B.TXT", cookie, { texts: ["Duo."] })).status, 200);
  const again = await call("POST", "/api/session/end", cookie);
  assert.equal(again.status, 409);
  assert.match(again.body.error, /already have a pull request/);

  // Counted only once merged, as for the Overseer.
  git("-c", "user.name=t", "-c", "user.email=t@t", "merge", "-q", "--no-ff", "-m", "merge", branch);
  assert.equal((await call("POST", "/api/sync", cookie)).body.reviewed, 1);
  assert.equal((await call("POST", "/api/session/end", cookie)).status, 200, "free to open the next one");
});

test("a banned Google account cannot sign in again", async () => {
  await db.execute("update users set banned = 1 where login = 'g_1'");
  const { callback, cookie } = await googleSignIn(claims("111"));
  assert.equal(callback.status, 403);
  assert.equal(cookie, "");
});

test("session cookies from before roles existed are signed out", async () => {
  const old = encodeSession(SECRET, { login: "michelmilezzi", name: "Michel", email: "x" } as never);
  assert.equal((await call("GET", "/api/files", `ludovico_session=${old}`)).status, 401);
});

test("display names cannot mention, link or format in a pull request", () => {
  assert.equal(publicName("@michel [click](http://x) <b>Ana</b>\n`rm`"), "michel clickhttpx bAnab rm");
  assert.equal(publicName("   "), "Anonymous contributor");
  assert.equal(publicName("José da Silva"), "José da Silva");
});
