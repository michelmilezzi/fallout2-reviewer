// MySQL (or MariaDB) via mysql2. In production the connection comes from
// DB_HOST, DB_PORT, DB_NAME, DB_USER and DB_PASSWORD. Development without
// DB_HOST and the tests use a throwaway MySQL from mysql-memory-server.

import mysql from "mysql2/promise";

export interface DbConfig {
  host: string;
  port: number;
  database: string;
  user: string;
  password: string;
  /** TLS to the server, needed by most cloud MySQL hosts (TiDB Cloud, Aiven). */
  ssl: boolean;
}

export interface Db {
  /** Runs a statement with `?` placeholders and returns its rows. */
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  /** Runs an insert, update or delete. */
  execute(sql: string, params?: unknown[]): Promise<{ insertId: number; affectedRows: number }>;
  close(): Promise<void>;
}

// One open session per login: MySQL has no partial indexes, so a generated
// column holds the login only while the session is open, and a unique key on
// it allows any number of NULLs. Statements are split on semicolons, so keep
// them out of the comments below.
const SCHEMA = `
create table if not exists review_sessions (
  id int not null auto_increment primary key,
  login varchar(100) not null,
  status varchar(16) not null default 'open',  -- open, submitted, merged, closed
  branch varchar(255) null,
  pr_number int null,
  pr_url varchar(512) null,
  created_at datetime(3) not null default current_timestamp(3),
  submitted_at datetime(3) null,
  resolved_at datetime(3) null,
  open_login varchar(100) generated always as (case when status = 'open' then login end) stored,
  unique key review_sessions_one_open (open_login)
) engine = InnoDB default charset = utf8mb4 collate = utf8mb4_bin;

create table if not exists session_files (
  session_id int not null,
  path varchar(512) not null,  -- relative to original/ and translated/
  texts json not null,
  lines_total int not null,
  lines_changed int not null,
  warnings int not null,
  marked_at datetime(3) not null default current_timestamp(3),
  primary key (session_id, path),
  constraint session_files_session foreign key (session_id) references review_sessions (id) on delete cascade
) engine = InnoDB default charset = utf8mb4 collate = utf8mb4_bin;

create table if not exists users (
  id int not null auto_increment primary key,
  provider varchar(16) not null,  -- github or google
  provider_id varchar(255) not null,  -- GitHub user id, or Google's stable sub
  login varchar(100) not null,  -- the key used in review_sessions.login and branch names
  name varchar(255) not null,
  email varchar(320) null,  -- private, never published
  role varchar(16) not null,  -- overseer or contributor
  banned tinyint(1) not null default 0,
  created_at datetime(3) not null default current_timestamp(3),
  last_seen_at datetime(3) not null default current_timestamp(3),
  unique key users_provider (provider, provider_id),
  unique key users_login (login)
) engine = InnoDB default charset = utf8mb4 collate = utf8mb4_bin;

create table if not exists credits (
  session_id int not null primary key,  -- a merged review session whose reviewer goes in CREDITS.TXT
  credited_at datetime(3) null,  -- NULL until the name is in the translated CREDITS.TXT
  constraint credits_session foreign key (session_id) references review_sessions (id) on delete cascade
) engine = InnoDB default charset = utf8mb4 collate = utf8mb4_bin;
`;

export async function openDb(config: DbConfig): Promise<Db> {
  const pool = mysql.createPool({
    host: config.host,
    port: config.port,
    database: config.database,
    user: config.user,
    password: config.password,
    ssl: config.ssl ? { minVersion: "TLSv1.2", rejectUnauthorized: true } : undefined,
    // MySQL 8's default login (caching_sha2_password) sends the password
    // encrypted with the server's RSA key when there is no TLS. mysql2 only
    // fetches that key when allowed. Managed MySQL that is reached over the
    // host's private network without TLS (like the GoDaddy platform) needs it.
    allowPublicKeyRetrieval: !config.ssl,
    connectionLimit: 3,
    charset: "utf8mb4_bin",
    // Store and read every datetime as UTC, whatever the server's time zone.
    timezone: "Z",
    // MariaDB stores json as longtext: parse it here so both behave the same.
    typeCast(field, next) {
      if (field.type === "JSON") {
        const text = field.string("utf8");
        return text === null ? null : JSON.parse(text);
      }
      return next();
    },
  });
  // now() and current_timestamp in UTC on every connection.
  pool.pool.on("connection", (conn) => {
    conn.query("set time_zone = '+00:00'");
  });

  const db: Db = {
    query: async <T>(sql: string, params?: unknown[]) => {
      const [rows] = await pool.query(sql, params);
      return rows as T[];
    },
    execute: async (sql, params) => {
      const [result] = await pool.query<mysql.ResultSetHeader>(sql, params);
      return { insertId: result.insertId, affectedRows: result.affectedRows };
    },
    close: () => pool.end(),
  };
  for (const stmt of SCHEMA.split(";").map((s) => s.trim()).filter(Boolean)) {
    await db.query(stmt);
  }
  return db;
}

/**
 * Starts a throwaway MySQL server (mysql-memory-server, a dev dependency) for
 * development without DB_HOST and for tests. It uses an installed MySQL when
 * there is one and otherwise downloads it once. Everything is lost on stop.
 */
export async function startEphemeralMysql(): Promise<{ config: DbConfig; stop: () => Promise<void> }> {
  const { createDB } = await import("mysql-memory-server");
  const server = await createDB({ dbName: "ludovico", logLevel: "ERROR" });
  return {
    config: { host: "127.0.0.1", port: server.port, database: server.dbName, user: server.username, password: "", ssl: false },
    stop: () => server.stop(),
  };
}
