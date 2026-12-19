// People who signed in with GitHub (Overseers) or Google (Contributors).
// Wanderers have no row: they never write anything.
//
// `login` is the key the review tables use: the GitHub login for GitHub
// users (so review sessions from before this table existed still belong to
// them), and "g_<id>" for Google users, which also names their branches.
// GitHub logins cannot contain "_", so the two never collide.

import type { Db } from "./db.ts";

export type Role = "overseer" | "contributor" | "wanderer";

export interface UserRow {
  id: number;
  provider: string;
  provider_id: string;
  login: string;
  name: string;
  email: string | null;
  role: Role;
  banned: number;
}

const BAN_CACHE_MS = 60_000;

export class Users {
  private db: Db;
  private bans = new Map<string, { banned: boolean; at: number }>();

  constructor(db: Db) {
    this.db = db;
  }

  /** Creates or refreshes the user and returns the stored row. */
  async upsert(input: { provider: "github" | "google"; providerId: string; login?: string; name: string; email: string | null; role: Role }): Promise<UserRow> {
    // Google users get a placeholder login first and "g_<id>" right after the insert.
    const login = input.login ?? `new-${input.provider}-${input.providerId}`.slice(0, 100);
    await this.db.execute(
      `insert into users (provider, provider_id, login, name, email, role) values (?, ?, ?, ?, ?, ?)
       on duplicate key update name = values(name), email = values(email), role = values(role), last_seen_at = current_timestamp(3)`,
      [input.provider, input.providerId, login, input.name.slice(0, 255), input.email, input.role],
    );
    if (!input.login) {
      await this.db.execute(
        `update users set login = concat('g_', id) where provider = ? and provider_id = ? and login like 'new-%'`,
        [input.provider, input.providerId],
      );
    }
    const [row] = await this.db.query<UserRow>(`select * from users where provider = ? and provider_id = ?`, [input.provider, input.providerId]);
    this.bans.set(row.login, { banned: !!row.banned, at: Date.now() });
    return row;
  }

  /** Whether the login is banned, cached for a minute. */
  async isBanned(login: string): Promise<boolean> {
    const cached = this.bans.get(login);
    if (cached && Date.now() - cached.at < BAN_CACHE_MS) return cached.banned;
    const [row] = await this.db.query<{ banned: number }>(`select banned from users where login = ?`, [login]);
    const banned = !!row?.banned;
    this.bans.set(login, { banned, at: Date.now() });
    return banned;
  }
}
