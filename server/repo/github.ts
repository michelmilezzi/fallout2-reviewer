import { App, Octokit } from "octokit";
import type { DirectCommit, PullRequestInfo, PullState, Release, RepoBackend, ReviewChange } from "./types.ts";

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

  private configuredBranch?: string;
  private resolved?: string;
  private auth: GitHubAuth;

  /** Without `branch`, the repository's default branch is used. */
  constructor(fullName: string, branch: string | undefined, auth: GitHubAuth) {
    [this.owner, this.repo] = fullName.split("/");
    this.configuredBranch = branch;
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

  private async branch(): Promise<string> {
    if (!this.resolved) {
      const gh = await this.client();
      this.resolved = this.configuredBranch ?? (await gh.rest.repos.get({ owner: this.owner, repo: this.repo })).data.default_branch;
    }
    return this.resolved;
  }

  async headSha(): Promise<string> {
    const gh = await this.client();
    const branch = await this.branch();
    try {
      const { data } = await gh.rest.git.getRef({ owner: this.owner, repo: this.repo, ref: `heads/${branch}` });
      return data.object.sha;
    } catch (err) {
      if ((err as { status?: number }).status === 404) {
        throw new Error(`Branch "${branch}" not found in ${this.owner}/${this.repo}. Push the content first, or fix CONTENT_BRANCH.`);
      }
      throw err;
    }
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

  /** One commit on top of `baseSha` holding `files`; no ref is moved. Without `author` the app's bot account is the author. */
  private async commit(baseSha: string, files: { path: string; content: Uint8Array }[], message: string, author?: { name: string; email: string }): Promise<string> {
    const gh = await this.client();
    const { owner, repo } = this;

    // Blobs are sent as base64 of the exact bytes so the cp1252 encoding and
    // CRLF line endings reach the repo untouched.
    const tree = await Promise.all(
      files.map(async (f) => {
        const { data } = await gh.rest.git.createBlob({ owner, repo, content: Buffer.from(f.content).toString("base64"), encoding: "base64" });
        return { path: f.path, mode: "100644" as const, type: "blob" as const, sha: data.sha };
      }),
    );
    const base = await gh.rest.git.getCommit({ owner, repo, commit_sha: baseSha });
    const newTree = await gh.rest.git.createTree({ owner, repo, base_tree: base.data.tree.sha, tree });
    const commit = await gh.rest.git.createCommit({
      owner,
      repo,
      message,
      tree: newTree.data.sha,
      parents: [baseSha],
      ...(author ? { author: { ...author, date: new Date().toISOString() } } : {}),
    });
    return commit.data.sha;
  }

  async openReviewPullRequest(change: ReviewChange): Promise<PullRequestInfo> {
    const gh = await this.client();
    const { owner, repo } = this;
    const sha = await this.commit(change.baseSha, change.files, change.commitMessage, change.author);
    await gh.rest.git.createRef({ owner, repo, ref: `refs/heads/${change.branch}`, sha });
    const pr = await gh.rest.pulls.create({ owner, repo, head: change.branch, base: await this.branch(), title: change.title, body: change.body });
    return { number: pr.data.number, url: pr.data.html_url };
  }

  async commitToDefaultBranch(change: DirectCommit): Promise<string | null> {
    const gh = await this.client();
    const sha = await this.commit(change.baseSha, change.files, change.message);
    try {
      // force: false makes GitHub refuse anything but a fast-forward of the current head.
      await gh.rest.git.updateRef({ owner: this.owner, repo: this.repo, ref: `heads/${await this.branch()}`, sha, force: false });
    } catch (err) {
      if ((err as { status?: number }).status === 422 && /fast.forward/i.test((err as Error).message)) return null;
      throw err;
    }
    return sha;
  }

  async pullState(number: number): Promise<PullState> {
    const gh = await this.client();
    const { data } = await gh.rest.pulls.get({ owner: this.owner, repo: this.repo, pull_number: number });
    if (data.merged) return "merged";
    return data.state === "closed" ? "closed" : "open";
  }

  async releases(): Promise<Release[]> {
    const gh = await this.client();
    const list = await gh.paginate(gh.rest.repos.listReleases, { owner: this.owner, repo: this.repo, per_page: 100 });
    return list.map((r) => ({
      tag: r.tag_name,
      url: r.html_url,
      draft: r.draft,
      prerelease: r.prerelease,
      publishedAt: r.published_at ?? r.created_at,
      assets: r.assets.map((a) => ({ name: a.name, downloads: a.download_count })),
    }));
  }

  /** Stargazer count of any public repository, read with this app's credentials (5,000 requests an hour instead of 60). */
  async stargazers(fullName: string): Promise<number> {
    const gh = await this.client();
    const [owner, repo] = fullName.split("/");
    return (await gh.rest.repos.get({ owner, repo })).data.stargazers_count;
  }
}
