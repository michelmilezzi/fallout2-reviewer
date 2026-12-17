// Postgres in production (DATABASE_URL, e.g. a free Neon database); an
// embedded PGlite database for development and tests.

import pg from "pg";
import { PGlite } from "@electric-sql/pglite";

export interface Db {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  close(): Promise<void>;
}

const SCHEMA = `
create table if not exists review_sessions (
  id serial primary key,
  login text not null,
  status text not null default 'open',  -- open | submitted | merged | closed
  branch text,
  pr_number integer,
  pr_url text,
  created_at timestamptz not null default now(),
  submitted_at timestamptz,
  resolved_at timestamptz
);
create unique index if not exists review_sessions_one_open on review_sessions (login) where status = 'open';

create table if not exists session_files (
  session_id integer not null references review_sessions (id) on delete cascade,
  path text not null,  -- relative to original/ and translated/
  texts jsonb not null,
  lines_total integer not null,
  lines_changed integer not null,
  warnings integer not null,
  marked_at timestamptz not null default now(),
  primary key (session_id, path)
);
`;

export async function openDb(databaseUrl: string | undefined, pgliteDir: string): Promise<Db> {
  let db: Db;
  if (databaseUrl) {
    const pool = new pg.Pool({ connectionString: databaseUrl, max: 3 });
    db = {
      query: async (sql, params) => (await pool.query(sql, params)).rows,
      close: () => pool.end(),
    };
  } else {
    const lite = await PGlite.create(pgliteDir);
    db = {
      query: async <T>(sql: string, params?: unknown[]) => (await lite.query<T>(sql, params)).rows,
      close: () => lite.close(),
    };
  }
  for (const stmt of SCHEMA.split(";").map((s) => s.trim()).filter(Boolean)) {
    await db.query(stmt);
  }
  return db;
}
