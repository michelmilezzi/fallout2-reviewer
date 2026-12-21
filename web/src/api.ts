import type { LengthRule } from "../../shared/checks.ts";
import type { Format, PairedLine } from "../../shared/formats.ts";

export type FileState = "unreviewed" | "marked" | "pending" | "reviewed";

export type Role = "overseer" | "contributor" | "wanderer";

export interface User {
  login: string;
  name: string;
  role: Role;
}

/** Which sign-in buttons to show. */
export interface SignInMethods {
  github: boolean;
  google: boolean;
  wanderer: boolean;
}

export interface FileSummary {
  path: string;
  folder: string;
  format: Format;
  translated: boolean;
  state: FileState;
}

export interface FileDetail {
  path: string;
  format: Format;
  state: FileState;
  lines: PairedLine[];
  marked: string[] | null;
  rule: LengthRule;
}

export interface Session {
  id?: number;
  files: { path: string; lines_total: number; lines_changed: number; warnings: number; marked_at: string }[];
}

export interface Stats {
  total: number;
  translated: number;
  reviewed: number;
  pending: number;
  marked: number;
  folders: { folder: string; total: number; reviewed: number }[];
  pullRequests: { number: number; url: string; status: string; files: number; linesChanged: number; submittedAt: string }[];
}

export interface Downloads {
  total: number;
  releases: number;
  latest: {
    tag: string;
    url: string;
    downloads: number;
    publishedAt: string;
    file: { name: string; url: string } | null;
  } | null;
}

/** A "star on GitHub" link; stars is null when the server has no count. */
export interface StarredRepo {
  name: string;
  label: string;
  url: string;
  stars: number | null;
}

async function request<T>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: body === undefined ? {} : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `Request failed (${res.status})`);
  return data as T;
}

const enc = (path: string) => path.split("/").map(encodeURIComponent).join("/");

export const api = {
  me: () => request<{ user: User | null; signIn: SignInMethods }>("GET", "/api/me"),
  logout: () => request<void>("POST", "/auth/logout"),
  files: () => request<FileSummary[]>("GET", "/api/files"),
  file: (path: string) => request<FileDetail>("GET", `/api/file/${enc(path)}`),
  mark: (path: string, texts: string[]) => request<{ linesChanged: number; warnings: number }>("POST", `/api/session/files/${enc(path)}`, { texts }),
  unmark: (path: string) => request<void>("DELETE", `/api/session/files/${enc(path)}`),
  session: () => request<Session>("GET", "/api/session"),
  endReview: () => request<{ prNumber: number; prUrl: string; files: number }>("POST", "/api/session/end"),
  stats: () => request<Stats>("GET", "/api/stats"),
  sync: () => request<Stats>("POST", "/api/sync"),
  downloads: () => request<Downloads | null>("GET", "/api/downloads"),
  stars: () => request<StarredRepo[]>("GET", "/api/stars"),
};
