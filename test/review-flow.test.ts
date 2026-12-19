// End to end through the HTTP API, with a local git repo standing in for GitHub.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { createApp } from "../server/app.ts";
import { loadConfig } from "../server/config.ts";
import { openDb, startEphemeralMysql, type Db } from "../server/db.ts";
import { LocalGitRepo } from "../server/repo/local.ts";
import { Reviews } from "../server/reviews.ts";
import { encodeCp1252, decodeCp1252 } from "../shared/codec.ts";

const ORIGINAL_MSG = "# Brahmin\r\n{100}{}{You see a brahmin.}\r\n{101}{}{A two-headed\r\n  cow.}\r\n{000}{}{Moo.}\r\n";
const TRANSLATED_MSG = "# Brahmin\r\n{100}{}{Você vê um brahmin.}\r\n{101}{}{Uma vaca de\r\n  duas cabeças.}\r\n{000}{}{Muu.}\r\n";
const ORIGINAL_TXT = "1:The Vats are gone.\r\n2:The mutants flee.\r\n";
const TRANSLATED_TXT = "1:Os tanques se foram.\r\n2:Os mutantes fogem.\r\n";
const ORIGINAL_CREDITS = "#PROGRAMMING\r\n\r\n@Lead Programmer\r\nJesse Reynolds\r\n\r\n@Thanks\r\nEnjoy...";
const TRANSLATED_CREDITS = "#PROGRAMMING\r\n\r\n@Tradução (pt-br)\r\nMichel Luiz Milezzi\r\n\r\n@Lead Programmer\r\nJesse Reynolds\r\n\r\n@Thanks\r\nEnjoy...";

let dir: string;
let db: Db;
let stopMysql: () => Promise<void>;
let base: string;
let server: ReturnType<ReturnType<typeof createApp>["listen"]>;
let cookie = "";
const git = (...args: string[]) => execFileSync("git", args, { cwd: dir }).toString().trim();

async function call(method: string, path: string, body?: unknown) {
  const res = await fetch(base + path, {
    method,
    headers: { cookie, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: "manual",
  });
  const text = await res.text();
  const json = res.headers.get("content-type")?.includes("json");
  return { status: res.status, body: json ? JSON.parse(text) : text, headers: res.headers };
}

before(async () => {
  dir = mkdtempSync(join(tmpdir(), "ludovico-content-"));
  for (const [path, content] of Object.entries({
    "original/dialog/ACBrahmn.msg": ORIGINAL_MSG,
    "translated/dialog/ACBrahmn.msg": TRANSLATED_MSG,
    "original/cuts/NAR_1.TXT": ORIGINAL_TXT,
    "translated/cuts/NAR_1.TXT": TRANSLATED_TXT,
    "original/game/untranslated.msg": "{1}{}{Hi}\r\n",
    "original/text/CREDITS.TXT": ORIGINAL_CREDITS,
    "translated/text/CREDITS.TXT": TRANSLATED_CREDITS,
  })) {
    mkdirSync(join(dir, path, ".."), { recursive: true });
    writeFileSync(join(dir, path), encodeCp1252(content));
  }
  git("init", "-q", "-b", "main");
  git("add", ".");
  git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "seed");

  const config = loadConfig({ LOCAL_CONTENT_REPO: dir, DEV_LOGIN: "michel" });
  // A throwaway MySQL server (an installed mysqld, or one downloaded on first run).
  const mysql = await startEphemeralMysql();
  stopMysql = mysql.stop;
  db = await openDb(mysql.config);
  const app = createApp(config, new Reviews(new LocalGitRepo(dir), db));
  server = app.listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  server.close();
  await db.close();
  await stopMysql();
});

test("API needs a signed-in user", async () => {
  assert.equal((await call("GET", "/api/files")).status, 401);
  const login = await call("GET", "/auth/login");
  assert.equal(login.status, 302);
  cookie = login.headers.get("set-cookie")!.split(";")[0];
  assert.equal((await call("GET", "/api/me")).body.user.login, "michel");
});

test("lists files with translation status", async () => {
  const files = (await call("GET", "/api/files")).body;
  assert.deepEqual(
    files.map((f: any) => [f.path, f.translated, f.state]),
    [
      ["cuts/NAR_1.TXT", true, "unreviewed"],
      ["dialog/ACBrahmn.msg", true, "unreviewed"],
      ["game/untranslated.msg", false, "unreviewed"],
    ],
  );
});

test("CREDITS.TXT is left out of the line-by-line review", async () => {
  assert.ok(!(await call("GET", "/api/files")).body.some((f: any) => /credits/i.test(f.path)));
  assert.equal((await call("GET", "/api/file/text/CREDITS.TXT")).status, 400);
  assert.equal((await call("POST", "/api/session/files/text/CREDITS.TXT", { texts: [] })).status, 400);
});

test("shows a file as paired lines", async () => {
  const file = (await call("GET", "/api/file/dialog/ACBrahmn.msg")).body;
  assert.equal(file.format, "msg");
  assert.deepEqual(file.lines[1], { index: 1, id: "101", sound: "", original: "A two-headed cow.", translated: "Uma vaca de duas cabeças." });
});

test("mark as reviewed validates and stores the file in the open session", async () => {
  const bad = await call("POST", "/api/session/files/dialog/ACBrahmn.msg", { texts: ["{oops}", "b", "c"] });
  assert.equal(bad.status, 422);
  assert.equal((await call("POST", "/api/session/files/dialog/ACBrahmn.msg", { texts: ["a"] })).status, 400);

  const texts = ["Você está vendo um brahmin.", "Uma vaca de duas cabeças.", "Muu."];
  const ok = await call("POST", "/api/session/files/dialog/ACBrahmn.msg", { texts });
  assert.deepEqual(ok.body, { path: "dialog/ACBrahmn.msg", linesChanged: 1, warnings: 2 });
  assert.equal((await call("POST", "/api/session/files/cuts/NAR_1.TXT", { texts: ["Os tanques se foram.", "Os mutantes fogem."] })).status, 200);

  assert.deepEqual((await call("GET", "/api/file/dialog/ACBrahmn.msg")).body.marked, texts);
  assert.equal((await call("GET", "/api/session")).body.files.length, 2);
  assert.equal((await call("GET", "/api/stats")).body.marked, 2);
  assert.equal(git("branch", "--list", "review/*"), "", "nothing reaches git before End review");
});

test("end review commits all marked files on one branch, in the original format", async () => {
  const res = await call("POST", "/api/session/end");
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.files, 2);

  const branch = git("branch", "--list", "review/*", "--format=%(refname:short)");
  assert.match(branch, /^review\/michel\/\d{8}-\d{6}$/);
  assert.equal(git("rev-list", "--count", `main..${branch}`), "1");
  assert.equal(git("log", "-1", "--format=%an <%ae>", branch), "michel <michel@users.noreply.github.com>");
  assert.deepEqual(git("diff", "--name-only", `main..${branch}`).split("\n"), ["translated/dialog/ACBrahmn.msg"]);

  // Header, ids, CRLF, cp1252 and the untouched multi-line entry stay byte for byte.
  const rebuilt = decodeCp1252(execFileSync("git", ["show", `${branch}:translated/dialog/ACBrahmn.msg`], { cwd: dir }));
  assert.equal(rebuilt, TRANSLATED_MSG.replace("Você vê um brahmin.", "Você está vendo um brahmin."));

  const stats = (await call("GET", "/api/stats")).body;
  assert.equal(stats.pending, 2);
  assert.equal(stats.reviewed, 0);
  assert.equal((await call("POST", "/api/session/files/cuts/NAR_1.TXT", { texts: ["x", "y"] })).status, 409);
});

test("files count as reviewed only after the pull request is merged", async () => {
  assert.equal((await call("POST", "/api/sync")).body.reviewed, 0);
  const branch = git("branch", "--list", "review/*", "--format=%(refname:short)");
  git("-c", "user.name=t", "-c", "user.email=t@t", "merge", "-q", "--no-ff", "-m", "merge", branch);
  const stats = (await call("POST", "/api/sync")).body;
  assert.equal(stats.reviewed, 2);
  assert.equal(stats.pending, 0);
  assert.equal(stats.pullRequests[0].status, "merged");
});

const credits = () => decodeCp1252(execFileSync("git", ["show", "main:translated/text/CREDITS.TXT"], { cwd: dir }));

test("a merged reviewer is credited in CREDITS.TXT, once", async () => {
  // DEV_LOGIN has no users row, so the login is the name.
  assert.equal(credits(), TRANSLATED_CREDITS.replace("Milezzi\r\n", "Milezzi\r\n\r\n@Revisão (pt-br)\r\nmichel\r\n"));
  assert.equal(git("log", "-1", "--format=%an|%s", "main"), "Ludovico|Credit reviewer in CREDITS.TXT");
  assert.equal(git("status", "--porcelain"), "", "the checked-out working tree follows the commit");
  assert.equal(git("show", "main:original/text/CREDITS.TXT"), ORIGINAL_CREDITS, "original/ untouched");

  // A later sync, or a reviewer already listed, adds nothing.
  const head = git("rev-parse", "main");
  await call("POST", "/api/sync");
  assert.equal(git("rev-parse", "main"), head);

  // A second reviewer with a real name goes under the same section, after the first.
  await db.execute(`insert into users (provider, provider_id, login, name, email, role) values ('google', '42', 'g_42', 'Ana Sóuza <ana@example.com>', 'ana@example.com', 'contributor')`);
  const { insertId } = await db.execute(`insert into review_sessions (login, status, pr_number, resolved_at) values ('g_42', 'merged', 99, current_timestamp(3))`);
  await call("POST", "/api/sync");
  assert.match(credits(), /@Revisão \(pt-br\)\r\nmichel\r\nAna Sóuza anaexample.com\r\n\r\n@Lead Programmer/);
  assert.ok(!credits().includes("@example"), "no email in the file");
  await db.execute(`delete from review_sessions where id = ?`, [insertId]);
});

test("a pull request closed without merging releases its files", async () => {
  await call("POST", "/api/session/files/cuts/NAR_1.TXT", { texts: ["Os tanques sumiram.", "Os mutantes fogem."] });
  await call("POST", "/api/session/end");
  const branch = git("branch", "--list", "review/*", "--no-merged", "main", "--format=%(refname:short)");
  git("branch", "-D", branch);
  const stats = (await call("POST", "/api/sync")).body;
  assert.equal(stats.pullRequests[0].status, "closed");
  const files = (await call("GET", "/api/files")).body;
  assert.equal(files.find((f: any) => f.path === "cuts/NAR_1.TXT").state, "reviewed", "the earlier merged review still counts");
});
