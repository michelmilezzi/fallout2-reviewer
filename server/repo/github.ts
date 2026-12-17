import { App, Octokit } from "octokit";
import type { PullRequestInfo, PullState, RepoBackend, ReviewChange } from "./types.ts";

export type GitHubAuth =
  | { kind: "app"; appId: string; privateKey: string; installationId: number }
  | { kind: "token"; token: string };

export class GitHubRepo implements RepoBackend {
  private octokit?: Octokit;
  private owner: string;
  private repo: string;
  // tree sha -> (path -> blob sha); trees are immutable so this never goes stale
  private trees = new Map<string, Map<string, string>>();
  private blobs = new Map<string, Uint8Array>();

  private branch: string;
  private auth: GitHubAuth;

  constructor(fullName: string, branch: string, auth: GitHubAuth) {
    [this.owner, this.repo] = fullName.split("/");
    this.branch = branch;
    this.auth = auth;
  }

  private async client(): Promise<Octokit> {
    if (!this.octokit) {
      if (this.auth.kind === "token") {
        this.octokit = new Octokit({ auth: this.auth.token });
      } else {
        const app = new App({ appId: this.auth.appId, privateKey: this.auth.privateKey });
        // installation tokens expire after an hour; this client renews them itself
        this.octokit = await app.getInstallationOctokit(this.auth.installationId);
      }
    }
    return this.octokit;
  }

  async headSha(): Promise<string> {
    const gh = await this.client();
    const { data } = await gh.rest.git.getRef({ owner: this.owner, repo: this.repo, ref: `heads/${this.branch}` });
    return data.object.sha;
  }

  private async tree(sha: string): Promise<Map<string, string>> {
    let tree = this.trees.get(sha);
    if (!tree) {
      const gh = await this.client();
      const { data } = await gh.rest.git.getTree({ owner: this.owner, repo: this.repo, tree_sha: sha, recursive: "true" });
      if (data.truncated) throw new Error("Repository tree is too large to list in one call");
      tree = new Map(data.tree.filter((t) => t.type === "blob").map((t) => [t.path!, t.sha!]));
      this.trees.set(sha, tree);
    }
    return tree;
  }

  async listFiles(sha: string): Promise<string[]> {
    return [...(await this.tree(sha)).keys()];
  }

  async readFile(sha: string, path: string): Promise<Uint8Array> {
    const blobSha = (await this.tree(sha)).get(path);
    if (!blobSha) throw new Error(`${path} not found`);
    let bytes = this.blobs.get(blobSha);
    if (!bytes) {
      const gh = await this.client();
      const { data } = await gh.rest.git.getBlob({ owner: this.owner, repo: this.repo, file_sha: blobSha });
      bytes = new Uint8Array(Buffer.from(data.content, "base64"));
      this.blobs.set(blobSha, bytes);
    }
    return bytes;
  }

  async openReviewPullRequest(change: ReviewChange): Promise<PullRequestInfo> {
    const gh = await this.client();
    const { owner, repo } = this;

    // Blobs are sent as base64 of the exact bytes so the cp1252 encoding and
    // CRLF line endings reach the repo untouched.
    const tree = await Promise.all(
      change.files.map(async (f) => {
        const { data } = await gh.rest.git.createBlob({ owner, repo, content: Buffer.from(f.content).toString("base64"), encoding: "base64" });
        return { path: f.path, mode: "100644" as const, type: "blob" as const, sha: data.sha };
      }),
    );
    const base = await gh.rest.git.getCommit({ owner, repo, commit_sha: change.baseSha });
    const newTree = await gh.rest.git.createTree({ owner, repo, base_tree: base.data.tree.sha, tree });
    const commit = await gh.rest.git.createCommit({
      owner,
      repo,
      message: change.commitMessage,
      tree: newTree.data.sha,
      parents: [change.baseSha],
      author: { ...change.author, date: new Date().toISOString() },
    });
    await gh.rest.git.createRef({ owner, repo, ref: `refs/heads/${change.branch}`, sha: commit.data.sha });
    const pr = await gh.rest.pulls.create({ owner, repo, head: change.branch, base: this.branch, title: change.title, body: change.body });
    return { number: pr.data.number, url: pr.data.html_url };
  }

  async pullState(number: number): Promise<PullState> {
    const gh = await this.client();
    const { data } = await gh.rest.pulls.get({ owner: this.owner, repo: this.repo, pull_number: number });
    if (data.merged) return "merged";
    return data.state === "closed" ? "closed" : "open";
  }
}
