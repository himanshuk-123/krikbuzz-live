import { PGlite } from "@electric-sql/pglite";
import pg from "pg";

export type Db = {
  query<T = unknown>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>;
  close(): Promise<void>;
};

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS users (
     id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
     email text NOT NULL UNIQUE,
     name text NOT NULL,
     password_hash text NOT NULL,
     role text NOT NULL DEFAULT 'fan' CHECK (role IN ('fan', 'admin')),
     created_at timestamptz NOT NULL DEFAULT now()
   )`,
  // The primary key is what makes a duplicate or reused sequence number impossible.
  `CREATE TABLE IF NOT EXISTS balls (
     match_id text NOT NULL,
     seq integer NOT NULL,
     game integer NOT NULL,
     data jsonb NOT NULL,
     PRIMARY KEY (match_id, seq)
   )`,
  `CREATE TABLE IF NOT EXISTS predictions (
     match_id text NOT NULL,
     game integer NOT NULL,
     innings integer NOT NULL,
     over integer NOT NULL,
     user_id uuid NOT NULL REFERENCES users (id),
     bucket text NOT NULL CHECK (bucket IN ('0-5', '6-10', '11+')),
     runs integer,
     points integer,
     created_at timestamptz NOT NULL DEFAULT now(),
     PRIMARY KEY (match_id, game, innings, over, user_id)
   )`,
  `CREATE TABLE IF NOT EXISTS chat (
     id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
     match_id text NOT NULL,
     user_id uuid NOT NULL REFERENCES users (id),
     text text NOT NULL,
     created_at timestamptz NOT NULL DEFAULT now()
   )`,
  `CREATE INDEX IF NOT EXISTS chat_by_match ON chat (match_id, id)`,
];

/** Real Postgres when a URL is given, otherwise an embedded Postgres (same SQL). */
export async function openDb(url: string | undefined, localPath = ".data"): Promise<Db> {
  let db: Db;
  if (url) {
    const pool = new pg.Pool({ connectionString: url, max: 10, connectionTimeoutMillis: 5000, query_timeout: 5000 });
    pool.on("error", (error) => console.error("database connection lost:", error.message));
    db = { query: (sql, params) => pool.query(sql, params) as never, close: () => pool.end() };
  } else {
    const lite = await PGlite.create(localPath);
    db = { query: (sql, params) => lite.query(sql, params) as never, close: () => lite.close() };
  }
  for (const statement of SCHEMA) await db.query(statement);
  return db;
}

/** True when an insert failed because that unique value already exists. */
export const isDuplicate = (error: unknown) => (error as { code?: string })?.code === "23505";
