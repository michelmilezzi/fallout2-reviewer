import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { LocalGitRepo } from "../server/repo/local.ts";

function repo(branch: string | null): string {
  const dir = mkdtempSync(join(tmpdir(), "ludovico-branch-"));
  execFileSync("git", ["init", "-q", "-b", branch ?? "main"], { cwd: dir });
  if (branch) {
    writeFileSync(join(dir, "a.txt"), "1:hi\n");
    execFileSync("git", ["add", "."], { cwd: dir });
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "seed"], { cwd: dir });
  }
  return dir;
}

test("uses the checked-out branch when none is configured", async () => {
  const dir = repo("master");
  assert.match(await new LocalGitRepo(dir).headSha(), /^[0-9a-f]{40}$/);
});

test("explains a configured branch that does not exist", async () => {
  await assert.rejects(new LocalGitRepo(repo("master"), "main").headSha(), /Branch "main" not found .*it has: master.*CONTENT_BRANCH/);
});

test("explains a repo with no commits and a folder that is not a repo", async () => {
  await assert.rejects(new LocalGitRepo(repo(null)).headSha(), /has no commits yet/);
  await assert.rejects(new LocalGitRepo(mkdtempSync(join(tmpdir(), "ludovico-plain-"))).headSha(), /is not a git repository/);
});
