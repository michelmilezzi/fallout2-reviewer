/** The repositories the app asks visitors to star, in the order they are shown. */
export const STAR_REPOS = [
  { name: "michelmilezzi/fallout2-ptbr", label: "translation" },
  { name: "michelmilezzi/fallout2-reviewer", label: "Mr. Handy" },
] as const;

export interface StarredRepo {
  /** owner/repo */
  name: string;
  /** Short words for the link, e.g. "translation". */
  label: string;
  url: string;
  /** Stargazer count, or null when GitHub could not be asked yet. */
  stars: number | null;
}

/**
 * Stargazer counts for STAR_REPOS, read from GitHub on the server so visitors'
 * browsers never call GitHub and the app stays far below the rate limit.
 * Counts are cached for an hour; a failed refresh keeps the last good count
 * for that repo, and the links are served even when no count is known.
 */
export class StarCounter {
  private source: ((fullName: string) => Promise<number>) | undefined;
  private ttlMs: number;
  private now: () => number;
  private counts = new Map<string, number>();
  private fetchedAt = -Infinity;
  private inFlight: Promise<StarredRepo[]> | null = null;

  constructor(source?: (fullName: string) => Promise<number>, ttlMs = 60 * 60_000, now = Date.now) {
    this.source = source;
    this.ttlMs = ttlMs;
    this.now = now;
  }

  get(): Promise<StarredRepo[]> {
    if (!this.source || this.now() - this.fetchedAt < this.ttlMs) return Promise.resolve(this.list());
    this.inFlight ??= this.refresh().finally(() => (this.inFlight = null));
    return this.inFlight;
  }

  private async refresh(): Promise<StarredRepo[]> {
    const source = this.source!;
    await Promise.all(
      STAR_REPOS.map(async ({ name }) => {
        try {
          this.counts.set(name, await source(name));
        } catch (err) {
          console.error(`star count for ${name} failed:`, (err as Error).message);
        }
      }),
    );
    this.fetchedAt = this.now();
    return this.list();
  }

  private list(): StarredRepo[] {
    return STAR_REPOS.map(({ name, label }) => ({ name, label, url: `https://github.com/${name}`, stars: this.counts.get(name) ?? null }));
  }
}
