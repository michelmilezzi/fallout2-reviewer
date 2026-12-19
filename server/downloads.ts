import type { Release } from "./repo/types.ts";

/** What the dashboard shows: all-time downloads of the translation packages. */
export interface Downloads {
  total: number;
  releases: number;
  latest: { tag: string; url: string; downloads: number; publishedAt: string } | null;
}

// The release workflow uploads fallout2-ptbr.zip (and later a setup .exe)
// next to a .sha256 file; only the packages count as downloads.
const PACKAGE = /\.(zip|exe)$/i;

/**
 * Sums GitHub's per-asset download_count over every published release.
 * Results are cached (GitHub's own counts lag a few minutes anyway), and a
 * failed refresh keeps serving the last good value.
 */
export class DownloadCounter {
  private source: () => Promise<Release[]>;
  private ttlMs: number;
  private now: () => number;
  private cached: Downloads | null = null;
  private fetchedAt = -Infinity;
  private inFlight: Promise<Downloads | null> | null = null;

  constructor(source: () => Promise<Release[]>, ttlMs = 15 * 60_000, now = Date.now) {
    this.source = source;
    this.ttlMs = ttlMs;
    this.now = now;
  }

  get(): Promise<Downloads | null> {
    if (this.now() - this.fetchedAt < this.ttlMs) return Promise.resolve(this.cached);
    this.inFlight ??= this.refresh().finally(() => (this.inFlight = null));
    return this.inFlight;
  }

  private async refresh(): Promise<Downloads | null> {
    try {
      this.cached = summarize(await this.source());
    } catch (err) {
      console.error("download count failed:", (err as Error).message);
    }
    this.fetchedAt = this.now();
    return this.cached;
  }
}

export function summarize(releases: Release[]): Downloads {
  const published = releases.filter((r) => !r.draft).sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
  const count = (r: Release) => r.assets.filter((a) => PACKAGE.test(a.name)).reduce((n, a) => n + a.downloads, 0);
  const newest = published.find((r) => !r.prerelease) ?? published[0];
  return {
    total: published.reduce((n, r) => n + count(r), 0),
    releases: published.length,
    latest: newest ? { tag: newest.tag, url: newest.url, downloads: count(newest), publishedAt: newest.publishedAt } : null,
  };
}
