import { fileURLToPath } from "node:url";
import { createApp } from "./app.ts";
import { loadConfig } from "./config.ts";
import { openDb, startEphemeralMysql } from "./db.ts";
import { DownloadCounter } from "./downloads.ts";
import { GitHubRepo } from "./repo/github.ts";
import { LocalGitRepo } from "./repo/local.ts";
import { Reviews } from "./reviews.ts";
import { StarCounter } from "./stars.ts";

const config = loadConfig();
let dbConfig = config.db;
if (!dbConfig) {
  // Development only (loadConfig refuses this in production): review state is lost on restart.
  console.warn("DB_HOST is not set: starting a throwaway local MySQL. Review sessions are lost when the server stops.");
  dbConfig = (await startEphemeralMysql()).config;
}
const db = await openDb(dbConfig);
const repo =
  config.content.kind === "local"
    ? new LocalGitRepo(config.content.path, config.content.branch)
    : new GitHubRepo(config.content.repo, config.content.branch, config.content.auth);
const reviews = new Reviews(repo, db);

const webDir = fileURLToPath(new URL("../dist", import.meta.url));
const downloads = repo instanceof GitHubRepo ? new DownloadCounter(() => repo.releases()) : undefined;
// Star links are always shown; counts need GitHub credentials, so a local content repo shows plain links.
const stars = new StarCounter(repo instanceof GitHubRepo ? (name) => repo.stargazers(name) : undefined);
createApp(config, reviews, webDir, downloads, stars).listen(config.port, () => {
  console.log(`Ludovico listening on port ${config.port}${config.baseUrl ? `, public URL ${config.baseUrl}` : ""}`);
});

// Merged pull requests are picked up here (and whenever the dashboard loads),
// so the app needs no webhook and survives sleeping on a free host.
// Fail early with a readable message when the content repo is not usable.
try {
  await repo.headSha();
} catch (err) {
  console.error(`Content repo problem: ${(err as Error).message}`);
  process.exit(1);
}

const sync = () => reviews.sync().catch((err) => console.error("sync failed:", err.message));
sync();
setInterval(sync, 60 * 60 * 1000).unref();
