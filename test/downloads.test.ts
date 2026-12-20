import assert from "node:assert/strict";
import { test } from "node:test";
import { DownloadCounter, summarize } from "../server/downloads.ts";
import type { Release } from "../server/repo/types.ts";

const release = (tag: string, publishedAt: string, assets: [string, number][], extra: Partial<Release> = {}): Release => ({
  tag,
  url: `https://github.com/o/r/releases/tag/${tag}`,
  draft: false,
  prerelease: false,
  publishedAt,
  assets: assets.map(([name, downloads]) => ({ name, downloads })),
  ...extra,
});

test("sums package downloads across releases, ignoring checksums and drafts", () => {
  const result = summarize([
    release("v0.2", "2020-01-01T00:00:00Z", [["pt_br.zip", 40]]),
    release("v0.3", "2026-12-20T00:00:00Z", [["fallout2-ptbr.zip", 7], ["fallout2-ptbr.zip.sha256", 99], ["fallout2-ptbr-setup.exe", 3]]),
    release("v0.4", "2026-12-21T00:00:00Z", [["fallout2-ptbr.zip", 500]], { draft: true }),
  ]);
  assert.deepEqual(result, {
    total: 50,
    releases: 2,
    latest: {
      tag: "v0.3",
      url: "https://github.com/o/r/releases/tag/v0.3",
      downloads: 10,
      publishedAt: "2026-12-20T00:00:00Z",
      file: { name: "fallout2-ptbr.zip", url: "https://github.com/o/r/releases/latest/download/fallout2-ptbr.zip" },
    },
  });
});

test("download link: tagged for a prerelease, none without a zip", () => {
  const pre = summarize([release("v0.5-rc1", "2026-12-22T00:00:00Z", [["fallout2-ptbr.zip", 1]], { prerelease: true })]);
  assert.deepEqual(pre.latest?.file, { name: "fallout2-ptbr.zip", url: "https://github.com/o/r/releases/download/v0.5-rc1/fallout2-ptbr.zip" });
  const noZip = summarize([release("v0.6", "2026-12-23T00:00:00Z", [["fallout2-ptbr-setup.exe", 2]])]);
  assert.equal(noZip.latest?.file, null);
});

test("no releases gives zero and no latest", () => {
  assert.deepEqual(summarize([]), { total: 0, releases: 0, latest: null });
});

test("caches for the TTL and keeps the last value when GitHub fails", async () => {
  let clock = 0;
  let calls = 0;
  let fail = false;
  const counter = new DownloadCounter(async () => {
    calls++;
    if (fail) throw new Error("rate limited");
    return [release("v0.3", "2026-12-20T00:00:00Z", [["fallout2-ptbr.zip", calls]])];
  }, 1000, () => clock);

  assert.equal((await counter.get())?.total, 1);
  assert.equal((await counter.get())?.total, 1);
  assert.equal(calls, 1);

  clock = 2000;
  fail = true;
  const original = console.error;
  console.error = () => {};
  try {
    assert.equal((await counter.get())?.total, 1);
  } finally {
    console.error = original;
  }
  assert.equal(calls, 2);
});
