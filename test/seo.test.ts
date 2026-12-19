// Search engine tags, robots.txt, sitemap.xml and the optional Google Analytics id.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { createApp } from "../server/app.ts";
import { loadConfig } from "../server/config.ts";
import type { Reviews } from "../server/reviews.ts";

const webDir = mkdtempSync(join(tmpdir(), "ludovico-seo-"));
writeFileSync(join(webDir, "index.html"), "<!doctype html><html lang=\"en\"><head><title>Mr. Handy</title></head><body></body></html>");
after(() => rmSync(webDir, { recursive: true, force: true }));

async function get(path: string, env: Record<string, string> = {}) {
  const config = loadConfig({ LOCAL_CONTENT_REPO: "/tmp", BASE_URL: "https://fallout2.michelmilezzi.com", ...env });
  const server = createApp(config, {} as Reviews, webDir).listen(0);
  try {
    const res = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}${path}`);
    return { status: res.status, headers: res.headers, body: await res.text() };
  } finally {
    server.close();
  }
}

test("the sign-in page has canonical, Open Graph and Twitter tags and may be indexed", async () => {
  const res = await get("/");
  assert.equal(res.status, 200);
  assert.match(res.body, /<link rel="canonical" href="https:\/\/fallout2\.michelmilezzi\.com\/" \/>/);
  assert.match(res.body, /<meta property="og:image" content="https:\/\/fallout2\.michelmilezzi\.com\/og-image\.png" \/>/);
  assert.match(res.body, /<meta name="twitter:card" content="summary_large_image" \/>/);
  assert.doesNotMatch(res.body, /noindex/);
  assert.equal(res.headers.get("x-robots-tag"), null);
});

test("review pages and other app paths are noindex", async () => {
  for (const path of ["/review/dialog/ACBrahmn.msg", "/anything"]) {
    const res = await get(path);
    assert.match(res.body, /<meta name="robots" content="noindex, nofollow" \/>/);
    assert.doesNotMatch(res.body, /og:image/);
    assert.equal(res.headers.get("x-robots-tag"), "noindex, nofollow");
  }
  assert.equal((await get("/api/me")).headers.get("x-robots-tag"), "noindex, nofollow");
});

test("robots.txt and sitemap.xml list only the public pages", async () => {
  const robots = await get("/robots.txt");
  assert.match(robots.body, /Disallow: \/api\//);
  assert.match(robots.body, /Sitemap: https:\/\/fallout2\.michelmilezzi\.com\/sitemap\.xml/);
  const sitemap = await get("/sitemap.xml");
  assert.match(sitemap.headers.get("content-type")!, /xml/);
  assert.deepEqual([...sitemap.body.matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => m[1]), [
    "https://fallout2.michelmilezzi.com/",
    "https://fallout2.michelmilezzi.com/privacy",
  ]);
});

test("Google Analytics is off without GA_MEASUREMENT_ID", async () => {
  assert.doesNotMatch((await get("/")).body, /ga-measurement-id/);
  const privacy = await get("/privacy");
  assert.doesNotMatch(privacy.body, /Google Analytics/);
  assert.match(privacy.body, /no ads or trackers/);
});

test("GA_MEASUREMENT_ID reaches the page and the privacy page explains it", async () => {
  const env = { GA_MEASUREMENT_ID: "G-ABC123XYZ" };
  assert.match((await get("/", env)).body, /<meta name="ga-measurement-id" content="G-ABC123XYZ" \/>/);
  assert.match((await get("/review/x.msg", env)).body, /ga-measurement-id/);
  assert.match((await get("/privacy", env)).body, /Google Analytics/);
  assert.equal(loadConfig({ LOCAL_CONTENT_REPO: "/tmp", GA_MEASUREMENT_ID: "UA-123-1" }).gaMeasurementId, undefined);
});
