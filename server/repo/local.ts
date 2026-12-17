// A local git repository standing in for GitHub, for development and tests.
// A "pull request" is a branch: it counts as merged once the branch tip is in
// the default branch (git merge it by hand), and as closed if the branch is
// deleted without merging.

import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PullRequestInfo, PullState, RepoBackend, ReviewChange } from "./types.ts";

function git(cwd: string, args: string[], opts: { env?: Record<string, string>; input?: Uint8Array } = {}): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      "git",
      args,
      { cwd, env: { ...process.env, ...opts.env }, encoding: "buffer", maxBuffer: 64 * 1024 * 1024 },
      (err, stdout, stderr) => (err ? reject(new Error(`git ${args.join(" ")}: ${stderr.toString() || err.message}`)) : resolve(stdout)),
    );
    if (opts.input) child.stdin!.end(opts.input);
  });
}

const text = async (p: Promise<Buffer>) => (await p).toString("utf8").trim();

export class LocalGitRepo implements RepoBackend {
  private dir: string;
  private configuredBranch?: string;
  private resolved?: string;

  /** Without `branch`, the branch checked out in `dir` is the default branch. */
  constructor(dir: string, branch?: string) {
    this.dir = dir;
    this.configuredBranch = branch;
  }

  private async branch(): Promise<string> {
    if (this.resolved) return this.resolved;
    try {
      await git(this.dir, ["rev-parse", "--git-dir"]);
    } catch {
      throw new Error(`${this.dir} is not a git repository. Run git init there and commit original/ and translated/.`);
    }
    const branches = (await text(git(this.dir, ["for-each-ref", "--format=%(refname:short)", "refs/heads/"]))).split("\n").filter(Boolean);
    if (!branches.length) {
      throw new Error(`${this.dir} has no commits yet. Commit original/ and translated/ first.`);
    }
    const branch = this.configuredBranch ?? (await text(git(this.dir, ["symbolic-ref", "--short", "HEAD"]).catch(() => Buffer.from(""))));
    if (!branches.includes(branch)) {
      throw new Error(
        `Branch "${branch}" not found in ${this.dir} (it has: ${branches.join(", ")}). ` +
          (this.configuredBranch ? "Fix CONTENT_BRANCH, or remove it to use the checked-out branch." : "Check out a branch there, or set CONTENT_BRANCH."),
      );
    }
    this.resolved = branch;
    return branch;
  }

  private get prFile() {
    return join(this.dir, ".git", "ludovico-pulls.json");
  }

  private async pulls(): Promise<{ number: number; branch: string; title: string }[]> {
    try {
      return JSON.parse(await readFile(this.prFile, "utf8"));
    } catch {
      return [];
    }
  }

  async headSha(): Promise<string> {
    return text(git(this.dir, ["rev-parse", `refs/heads/${await this.branch()}`]));
  }

  async listFiles(sha: string): Promise<string[]> {
    const out = await text(git(this.dir, ["ls-tree", "-r", "--name-only", "-z", sha]));
    return out.split("\0").filter(Boolean);
  }

  async readFile(sha: string, path: string): Promise<Uint8Array> {
    return new Uint8Array(await git(this.dir, ["cat-file", "blob", `${sha}:${path}`]));
  }

  async openReviewPullRequest(change: ReviewChange): Promise<PullRequestInfo> {
    const tmp = await mkdtemp(join(tmpdir(), "ludovico-index-"));
    try {
      const env = { GIT_INDEX_FILE: join(tmp, "index") };
      await git(this.dir, ["read-tree", change.baseSha], { env });
      for (const f of change.files) {
        const blob = await text(git(this.dir, ["hash-object", "-w", "--stdin"], { input: f.content }));
        await git(this.dir, ["update-index", "--add", "--cacheinfo", `100644,${blob},${f.path}`], { env });
      }
      const tree = await text(git(this.dir, ["write-tree"], { env }));
      const commit = await text(
        git(this.dir, ["commit-tree", tree, "-p", change.baseSha, "-m", change.commitMessage], {
          env: {
            GIT_AUTHOR_NAME: change.author.name,
            GIT_AUTHOR_EMAIL: change.author.email,
            GIT_COMMITTER_NAME: "Ludovico",
            GIT_COMMITTER_EMAIL: "ludovico@localhost",
          },
        }),
      );
      await git(this.dir, ["update-ref", `refs/heads/${change.branch}`, commit]);
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
    const pulls = await this.pulls();
    const number = pulls.length + 1;
    pulls.push({ number, branch: change.branch, title: change.title });
    await writeFile(this.prFile, JSON.stringify(pulls, null, 2));
    return { number, url: `local://${this.dir}#${change.branch}` };
  }

  async pullState(number: number): Promise<PullState> {
    const pr = (await this.pulls()).find((p) => p.number === number);
    if (!pr) return "closed";
    let tip: string;
    try {
      tip = await text(git(this.dir, ["rev-parse", "--verify", `refs/heads/${pr.branch}`]));
    } catch {
      return "closed";
    }
    try {
      await git(this.dir, ["merge-base", "--is-ancestor", tip, `refs/heads/${await this.branch()}`]);
      return "merged";
    } catch {
      return "open";
    }
  }
}
