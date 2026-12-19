// The OAuth callback URL must be the public address, not the port the app listens on behind a proxy.
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { createApp } from "../server/app.ts";
import { loadConfig } from "../server/config.ts";
import type { Reviews } from "../server/reviews.ts";

async function redirectUri(env: Record<string, string>, headers: Record<string, string> = {}) {
  const config = loadConfig({ LOCAL_CONTENT_REPO: "/tmp", GITHUB_CLIENT_ID: "Iv23test", GITHUB_CLIENT_SECRET: "s", PORT: "20011", ...env });
  const server = createApp(config, {} as Reviews).listen(0);
  try {
    const port = (server.address() as AddressInfo).port;
    const res = await fetch(`http://127.0.0.1:${port}/auth/login`, { headers, redirect: "manual" });
    assert.equal(res.status, 302);
    return new URL(res.headers.get("location")!).searchParams.get("redirect_uri");
  } finally {
    server.close();
  }
}

test("BASE_URL wins when set", async () => {
  const uri = await redirectUri({ BASE_URL: "https://fallout2.michelmilezzi.com/" }, { "x-forwarded-host": "other.example" });
  assert.equal(uri, "https://fallout2.michelmilezzi.com/auth/callback");
});

test("without BASE_URL, uses the host and scheme the proxy forwards", async () => {
  const uri = await redirectUri({}, { "x-forwarded-host": "a4lrwboea2.c44.airoapp.ai", "x-forwarded-proto": "https" });
  assert.equal(uri, "https://a4lrwboea2.c44.airoapp.ai/auth/callback");
});

test("in production a public host is always https, even if the proxy says http", async () => {
  const uri = await redirectUri(
    { NODE_ENV: "production", SESSION_SECRET: "x".repeat(32), DB_HOST: "db", DB_NAME: "n", DB_USER: "u" },
    { "x-forwarded-host": "fallout2.michelmilezzi.com", "x-forwarded-proto": "http" },
  );
  assert.equal(uri, "https://fallout2.michelmilezzi.com/auth/callback");
});

test("local development keeps http and the port", async () => {
  const uri = await redirectUri({});
  assert.match(uri!, /^http:\/\/127\.0\.0\.1:\d+\/auth\/callback$/);
});
