// Review workflow: reading file pairs from the content repo, keeping files
// marked as reviewed in the reviewer's open session, and turning a session
// into one pull request at End review.
//
// A file counts as reviewed only once its pull request is merged; sync()
// learns that by asking the repo, so no webhook is needed. Merged reviewers
// are then credited in the translated CREDITS.TXT (see credits.ts).

import { checkLine, DEFAULT_LENGTH_RULE, type LengthRule } from "../shared/checks.ts";
import { decodeCp1252, encodeCp1252 } from "../shared/codec.ts";
import { formatOf, normalizeMsgText, pairEntries, parseEntries, rebuild, type Format, type PairedLine } from "../shared/formats.ts";
import type { Db } from "./db.ts";
import type { RepoBackend } from "./repo/types.ts";
import { addReviewerCredits, creditName, isCreditsFile } from "./credits.ts";
import { Users, type Role } from "./users.ts";

export const ORIGINAL_DIR = "original/";
export const TRANSLATED_DIR = "translated/";

export type FileState = "unreviewed" | "marked" | "pending" | "reviewed";

export interface FileSummary {
  path: string;
  folder: string;
  format: Format;
  translated: boolean;
  state: FileState;
}

export interface Reviewer {
  /** GitHub login, "g_<id>" for Google users, or "wanderer". */
  login: string;
  name: string;
  email: string;
  role: Role;
  provider: "github" | "google" | "dev" | "guest";
}

/** Caps for Contributors; Overseers have none. */
export interface Limits {
  openPullRequests: number;
  filesPerPullRequest: number;
}

const NO_LIMITS: Limits = { openPullRequests: Infinity, filesPerPullRequest: Infinity };

/**
 * A display name that is safe in a public pull request and a git author line:
 * no @mentions, links, markdown or angle brackets, one short line.
 */
export function publicName(name: string): string {
  const clean = name
    .replace(/[\u0000-\u001f\u007f\s]+/g, " ")
    .replace(/[<>@`*_[\]()#|\\!~:/]/g, "")
    .replace(/ +/g, " ")
    .trim()
    .slice(0, 60);
  return clean || "Anonymous contributor";
}

export class HttpError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

interface SessionRow {
  id: number;
  login: string;
  status: string;
  branch: string | null;
  pr_number: number | null;
  pr_url: string | null;
  created_at: string;
  submitted_at: string | null;
  resolved_at: string | null;
}

interface SessionFileRow {
  session_id: number;
  path: string;
  texts: string[];
  lines_total: number;
  lines_changed: number;
  warnings: number;
  marked_at: string;
}

export class Reviews {
  private head?: { sha: string; at: number };
  private lastSync = 0;
  private crediting?: Promise<void>;

  private repo: RepoBackend;
  private db: Db;
  private rule: LengthRule;
  users: Users;

  constructor(repo: RepoBackend, db: Db, rule = DEFAULT_LENGTH_RULE) {
    this.repo = repo;
    this.db = db;
    this.rule = rule;
    this.users = new Users(db);
  }

  /** Default branch head, cached for 30 seconds. */
  async headSha(): Promise<string> {
    if (!this.head || Date.now() - this.head.at > 30_000) {
      this.head = { sha: await this.repo.headSha(), at: Date.now() };
    }
    return this.head.sha;
  }

  private async fileStates(login: string): Promise<Map<string, FileState>> {
    const rows = await this.db.query<{ path: string; status: string; login: string }>(
      `select f.path, s.status, s.login from session_files f join review_sessions s on s.id = f.session_id
       where s.status in ('merged', 'submitted') or (s.status = 'open' and s.login = ?)`,
      [login],
    );
    const rank: Record<FileState, number> = { unreviewed: 0, reviewed: 1, marked: 2, pending: 3 };
    const states = new Map<string, FileState>();
    for (const r of rows) {
      const state: FileState = r.status === "merged" ? "reviewed" : r.status === "submitted" ? "pending" : "marked";
      if (rank[state] > rank[states.get(r.path) ?? "unreviewed"]) states.set(r.path, state);
    }
    return states;
  }

  async listFiles(login: string): Promise<FileSummary[]> {
    const sha = await this.headSha();
    const all = await this.repo.listFiles(sha);
    const translated = new Set(all.filter((p) => p.startsWith(TRANSLATED_DIR)).map((p) => p.slice(TRANSLATED_DIR.length)));
    const states = await this.fileStates(login);
    return all
      .filter((p) => p.startsWith(ORIGINAL_DIR) && formatOf(p) && !isCreditsFile(p))
      .map((p) => {
        const path = p.slice(ORIGINAL_DIR.length);
        return {
          path,
          folder: path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "",
          format: formatOf(path)!,
          translated: translated.has(path),
          state: states.get(path) ?? "unreviewed",
        };
      })
      .sort((a, b) => a.path.localeCompare(b.path));
  }

  private async loadPair(sha: string, path: string) {
    const format = formatOf(path);
    if (!format || path.includes("..")) throw new HttpError(400, "Unsupported file");
    if (isCreditsFile(path)) {
      throw new HttpError(400, "CREDITS.TXT is not reviewed line by line: Ludovico adds each reviewer to it when their pull request is merged");
    }
    let originalBytes: Uint8Array, translatedBytes: Uint8Array;
    try {
      originalBytes = await this.repo.readFile(sha, ORIGINAL_DIR + path);
      translatedBytes = await this.repo.readFile(sha, TRANSLATED_DIR + path);
    } catch {
      throw new HttpError(404, `${path} is missing from original/ or translated/`);
    }
    const originalSource = decodeCp1252(originalBytes);
    const translatedEntries = parseEntries(format, decodeCp1252(translatedBytes));
    const pair = pairEntries(parseEntries(format, originalSource), translatedEntries);
    if (pair.error) throw new HttpError(422, `${path} cannot be reviewed: ${pair.error}`);
    return { format, originalSource, translatedEntries, lines: pair.lines };
  }

  private async openSession(login: string): Promise<SessionRow | undefined> {
    const [row] = await this.db.query<SessionRow>(`select * from review_sessions where login = ? and status = 'open'`, [login]);
    return row;
  }

  async getFile(login: string, path: string) {
    const { format, lines } = await this.loadPair(await this.headSha(), path);
    const states = await this.fileStates(login);
    const session = await this.openSession(login);
    let marked: string[] | null = null;
    if (session) {
      const [row] = await this.db.query<SessionFileRow>(`select texts from session_files where session_id = ? and path = ?`, [session.id, path]);
      if (row && row.texts.length === lines.length) marked = row.texts;
    }
    return { path, format, state: states.get(path) ?? "unreviewed", lines, marked, rule: this.rule };
  }

  private normalize(format: Format, text: string): string {
    return format === "msg" ? normalizeMsgText(text) : text;
  }

  async mark(login: string, path: string, texts: unknown, limits: Limits = NO_LIMITS) {
    const { format, lines } = await this.loadPair(await this.headSha(), path);
    if (!Array.isArray(texts) || texts.length !== lines.length || texts.some((t) => typeof t !== "string")) {
      throw new HttpError(400, `Expected ${lines.length} translated lines`);
    }
    if ((await this.fileStates(login)).get(path) === "pending") {
      throw new HttpError(409, "This file is in a pull request that is not merged yet");
    }
    const clean = (texts as string[]).map((t) => this.normalize(format, t));
    let warnings = 0;
    for (const [i, line] of lines.entries()) {
      const issues = checkLine(format, line.original, clean[i], this.rule);
      const error = issues.find((x) => x.severity === "error");
      if (error) throw new HttpError(422, `Line ${i + 1} ({${line.id}}): ${error.message}`);
      if (issues.length) warnings++;
    }
    const changed = clean.filter((t, i) => t !== lines[i].translated).length;

    let session = await this.openSession(login);
    if (session && Number.isFinite(limits.filesPerPullRequest)) {
      const [{ n }] = await this.db.query<{ n: number }>(
        `select cast(count(*) as signed) as n from session_files where session_id = ? and path <> ?`,
        [session.id, path],
      );
      if (n >= limits.filesPerPullRequest) {
        throw new HttpError(409, `A pull request can hold at most ${limits.filesPerPullRequest} files. End this review first.`);
      }
    }
    if (!session) {
      const { insertId } = await this.db.execute(`insert into review_sessions (login) values (?)`, [login]);
      [session] = await this.db.query<SessionRow>(`select * from review_sessions where id = ?`, [insertId]);
    }
    // values() is deprecated in MySQL 8.0.20+ but still works, and unlike the
    // row alias form it also runs on MariaDB, which many shared hosts use.
    await this.db.execute(
      `insert into session_files (session_id, path, texts, lines_total, lines_changed, warnings)
       values (?, ?, ?, ?, ?, ?)
       on duplicate key update texts = values(texts), lines_total = values(lines_total),
         lines_changed = values(lines_changed), warnings = values(warnings), marked_at = current_timestamp(3)`,
      [session.id, path, JSON.stringify(clean), lines.length, changed, warnings],
    );
    return { path, linesChanged: changed, warnings };
  }

  async unmark(login: string, path: string) {
    const session = await this.openSession(login);
    if (session) await this.db.execute(`delete from session_files where session_id = ? and path = ?`, [session.id, path]);
  }

  async session(login: string) {
    const session = await this.openSession(login);
    if (!session) return { files: [] };
    const files = await this.db.query<SessionFileRow>(
      `select path, lines_total, lines_changed, warnings, marked_at from session_files where session_id = ? order by marked_at`,
      [session.id],
    );
    return { id: session.id, createdAt: session.created_at, files };
  }

  /**
   * Rebuilds every marked file from its original as the template, commits them
   * all on a new branch and opens one pull request.
   */
  async endReview(reviewer: Reviewer, limits: Limits = NO_LIMITS) {
    const session = await this.openSession(reviewer.login);
    const files = session
      ? await this.db.query<SessionFileRow>(`select * from session_files where session_id = ? order by path`, [session.id])
      : [];
    if (!session || !files.length) throw new HttpError(400, "No files marked as reviewed in this session");
    if (files.length > limits.filesPerPullRequest) {
      throw new HttpError(409, `A pull request can hold at most ${limits.filesPerPullRequest} files. Remove some from this session first.`);
    }
    if (Number.isFinite(limits.openPullRequests)) {
      const [{ n }] = await this.db.query<{ n: number }>(
        `select cast(count(*) as signed) as n from review_sessions where login = ? and status = 'submitted'`,
        [reviewer.login],
      );
      if (n >= limits.openPullRequests) {
        throw new HttpError(
          409,
          limits.openPullRequests === 1
            ? "You already have a pull request waiting for review. You can open another once it is merged or closed."
            : `You already have ${n} pull requests waiting for review. You can open another once one is merged or closed.`,
        );
      }
    }
    const contributor = reviewer.role === "contributor";
    const who = contributor ? publicName(reviewer.name) : reviewer.login;

    const baseSha = await this.repo.headSha();
    const out: { path: string; content: Uint8Array }[] = [];
    for (const f of files) {
      const { format, originalSource, translatedEntries, lines } = await this.loadPair(baseSha, f.path);
      if (f.texts.length !== lines.length) throw new HttpError(409, `${f.path} changed since it was marked; review it again`);
      // Unchanged lines keep their exact bytes from translated/, so the pull
      // request diff shows only what the reviewer edited.
      const texts = f.texts.map((t, i) => (t === lines[i].translated ? translatedEntries[i].raw : t));
      const content = encodeCp1252(rebuild(format, originalSource, texts));

      // Read the result back: same entries as the original, same texts as reviewed.
      const check = pairEntries(parseEntries(format, originalSource), parseEntries(format, decodeCp1252(content)));
      if (check.error || check.lines.some((l, i) => l.translated !== this.normalize(format, f.texts[i]))) {
        throw new HttpError(500, `Rebuilt ${f.path} does not match the original format; nothing was submitted`);
      }
      out.push({ path: TRANSLATED_DIR + f.path, content });
    }

    const stamp = new Date().toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
    const branch = `review/${reviewer.login}/${stamp}`;
    const changed = files.reduce((n, f) => n + f.lines_changed, 0);
    const plural = files.length === 1 ? "" : "s";
    const title = contributor
      ? `Suggestion by ${who}: ${files.length} file${plural}`
      : `Review of ${files.length} file${plural} by ${reviewer.login}`;
    const body = [
      contributor
        ? `Suggested in Ludovico by ${who} (signed in with Google, Contributor \`${reviewer.login}\`): ${files.length} files, ${changed} lines changed. Merge to count these files as reviewed.`
        : `Reviewed in Ludovico by @${reviewer.login}: ${files.length} files, ${changed} lines changed.`,
      "",
      "| File | Lines | Changed | Lines with warnings |",
      "| --- | --- | --- | --- |",
      ...files.map((f) => `| \`${f.path}\` | ${f.lines_total} | ${f.lines_changed} | ${f.warnings} |`),
      "",
      `<!-- ludovico ${JSON.stringify({ session: session.id, files: files.map((f) => f.path) })} -->`,
    ].join("\n");
    const commitMessage = `${title}\n\n${files.map((f) => `- ${f.path}: ${f.lines_changed} lines changed`).join("\n")}`;

    const pr = await this.repo.openReviewPullRequest({
      branch,
      baseSha,
      title,
      body,
      commitMessage,
      author: { name: contributor ? who : reviewer.name, email: reviewer.email },
      files: out,
    });
    await this.db.execute(
      `update review_sessions set status = 'submitted', branch = ?, pr_number = ?, pr_url = ?, submitted_at = current_timestamp(3) where id = ?`,
      [branch, pr.number, pr.url, session.id],
    );
    return { prNumber: pr.number, prUrl: pr.url, files: files.length };
  }

  /** Asks the repo about every open review pull request and records merges and closes. */
  async sync(): Promise<void> {
    this.lastSync = Date.now();
    const submitted = await this.db.query<SessionRow>(`select * from review_sessions where status = 'submitted'`);
    for (const s of submitted) {
      const state = await this.repo.pullState(s.pr_number!);
      if (state !== "open") {
        await this.db.execute(`update review_sessions set status = ?, resolved_at = current_timestamp(3) where id = ?`, [state, s.id]);
      }
    }
    if (submitted.length) this.head = undefined;
    // Every merged session is due a credit, including ones merged before
    // credits existed. Rows that are already there (credited or not) stay.
    await this.db.execute(`insert ignore into credits (session_id) select id from review_sessions where status = 'merged'`);
    try {
      await this.creditReviewers();
    } catch (err) {
      // Never block review syncing; the names are added on a later sync.
      console.error("crediting reviewers failed:", (err as Error).message);
    }
  }

  /**
   * Adds the reviewers of merged sessions that are not credited yet to the
   * "@Revisão (pt-br)" section of the translated CREDITS.TXT, in one commit
   * on the default branch. Names already listed there are not added again,
   * and a name removed by hand later does not come back.
   */
  creditReviewers(): Promise<void> {
    this.crediting ??= this.addCredits().finally(() => (this.crediting = undefined));
    return this.crediting;
  }

  private async addCredits(): Promise<void> {
    const due = await this.db.query<{ session_id: number; login: string; name: string | null }>(
      `select c.session_id, s.login, u.name from credits c
       join review_sessions s on s.id = c.session_id
       left join users u on u.login = s.login
       where c.credited_at is null order by s.resolved_at, s.id`,
    );
    if (!due.length) return;
    // Users without a row (DEV_LOGIN) go in by login; Google logins (g_<id>)
    // are not names, so such a reviewer is skipped rather than listed by id.
    const names = due.map((d) => creditName(d.name ?? (d.login.startsWith("g_") ? "" : d.login))).filter((n): n is string => !!n);

    for (let attempt = 0; attempt < 3; attempt++) {
      const baseSha = await this.repo.headSha();
      const paths = (await this.repo.listFiles(baseSha)).filter((p) => p.startsWith(TRANSLATED_DIR) && isCreditsFile(p));
      if (!paths.length) return; // nothing to credit into yet: stay due
      const files: { path: string; content: Uint8Array }[] = [];
      for (const path of paths) {
        const updated = addReviewerCredits(decodeCp1252(await this.repo.readFile(baseSha, path)), names);
        if (updated !== null) files.push({ path, content: encodeCp1252(updated) });
      }
      if (files.length) {
        const message = `Credit ${names.length === 1 ? "reviewer" : "reviewers"} in CREDITS.TXT\n\n${names.map((n) => `- ${n}`).join("\n")}`;
        if ((await this.repo.commitToDefaultBranch({ baseSha, message, files })) === null) continue; // branch moved: read it again
        this.head = undefined;
      }
      await this.db.execute(
        `update credits set credited_at = current_timestamp(3) where session_id in (${due.map(() => "?").join(", ")})`,
        due.map((d) => d.session_id),
      );
      return;
    }
    throw new Error("the default branch kept moving; will try again on the next sync");
  }

  async syncIfStale(maxAgeMs = 60_000): Promise<void> {
    if (Date.now() - this.lastSync > maxAgeMs) await this.sync();
  }

  async stats(login: string) {
    await this.syncIfStale();
    const files = await this.listFiles(login);
    const count = (state: FileState) => files.filter((f) => f.state === state).length;
    const sessions = await this.db.query<SessionRow & { files: number; lines_changed: number }>(
      `select s.*, cast(count(f.path) as signed) as files, cast(coalesce(sum(f.lines_changed), 0) as signed) as lines_changed
       from review_sessions s left join session_files f on f.session_id = s.id
       where s.status <> 'open' group by s.id order by s.submitted_at desc limit 20`,
    );
    const folders = new Map<string, { folder: string; total: number; reviewed: number }>();
    for (const f of files) {
      const entry = folders.get(f.folder) ?? { folder: f.folder, total: 0, reviewed: 0 };
      entry.total++;
      if (f.state === "reviewed") entry.reviewed++;
      folders.set(f.folder, entry);
    }
    return {
      total: files.length,
      translated: files.filter((f) => f.translated).length,
      reviewed: count("reviewed"),
      pending: count("pending"),
      marked: count("marked"),
      folders: [...folders.values()],
      pullRequests: sessions.map((s) => ({
        number: s.pr_number,
        url: s.pr_url,
        status: s.status,
        files: s.files,
        linesChanged: s.lines_changed,
        submittedAt: s.submitted_at,
      })),
    };
  }
}

export type { PairedLine };
