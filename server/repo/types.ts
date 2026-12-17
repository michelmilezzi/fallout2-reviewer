// Where the content lives. Paths are repo-relative, e.g.
// "original/dialog/ACBrahmn.msg" and "translated/dialog/ACBrahmn.msg".

export type PullState = "open" | "merged" | "closed";

export interface PullRequestInfo {
  number: number;
  url: string;
}

export interface ReviewChange {
  branch: string;
  baseSha: string;
  title: string;
  body: string;
  commitMessage: string;
  author: { name: string; email: string };
  files: { path: string; content: Uint8Array }[];
}

export interface RepoBackend {
  /** Commit sha of the default branch. */
  headSha(): Promise<string>;
  /** Every file path in the tree of `sha`. */
  listFiles(sha: string): Promise<string[]>;
  readFile(sha: string, path: string): Promise<Uint8Array>;
  /** Creates `branch` from `baseSha` with one commit holding `files`, and opens a pull request. */
  openReviewPullRequest(change: ReviewChange): Promise<PullRequestInfo>;
  pullState(number: number): Promise<PullState>;
}
