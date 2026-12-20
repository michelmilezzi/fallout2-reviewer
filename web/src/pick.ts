import type { FileSummary } from "./api.ts";

// Pure helpers shared by the dashboard and the review page, so both pick files the same way.
// `files` comes from /api/files, already sorted by path (server/reviews.ts listFiles), which is
// the order the dashboard lists them in.

/** The next file after `current` in list order that can be opened (has a translation), or null at the end. */
export function nextFile(files: FileSummary[], current: string): FileSummary | null {
  const i = files.findIndex((f) => f.path === current);
  return files.slice(i + 1).find((f) => f.translated) ?? null;
}

/** Translated files nobody has reviewed yet, optionally in one folder: the pool for a random pick. */
export function randomPool(files: FileSummary[], folder = "", exclude?: string): FileSummary[] {
  return files.filter((f) => f.translated && f.state === "unreviewed" && (!folder || f.folder === folder) && f.path !== exclude);
}

export function randomFile(files: FileSummary[], folder = "", exclude?: string, random = Math.random): FileSummary | null {
  const pool = randomPool(files, folder, exclude);
  return pool.length ? pool[Math.floor(random() * pool.length)] : null;
}
