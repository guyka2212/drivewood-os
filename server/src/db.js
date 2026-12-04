// Turso (libSQL) connection and schema. The schema is applied once per server instance;
// every statement is idempotent so two instances starting together are fine.
import { createClient } from "@libsql/client";

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS users (
     id TEXT PRIMARY KEY,
     email TEXT NOT NULL UNIQUE,
     pass_hash TEXT NOT NULL,
     confirmed_at TEXT,
     created_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS sessions (
     id TEXT PRIMARY KEY,
     user_id TEXT NOT NULL,
     refresh_hash TEXT NOT NULL,
     prev_hash TEXT,
     rotated_at INTEGER,
     expires_at INTEGER NOT NULL,
     created_at INTEGER NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id)`,
  `CREATE TABLE IF NOT EXISTS email_tokens (
     hash TEXT PRIMARY KEY,
     user_id TEXT NOT NULL,
     expires_at INTEGER NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS email_tokens_user ON email_tokens(user_id)`,
  `CREATE TABLE IF NOT EXISTS profiles (
     id TEXT PRIMARY KEY,
     username TEXT NOT NULL UNIQUE,
     terms_version TEXT NOT NULL,
     privacy_version TEXT NOT NULL,
     accepted_at TEXT NOT NULL,
     created_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS devices (
     id TEXT PRIMARY KEY,
     owner TEXT NOT NULL,
     name TEXT NOT NULL,
     kind TEXT NOT NULL,
     cert_sha256 TEXT NOT NULL,
     lan_addr TEXT,
     last_seen TEXT NOT NULL,
     created_at TEXT NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS devices_owner ON devices(owner)`,
  `CREATE TABLE IF NOT EXISTS transfers (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     owner TEXT NOT NULL,
     from_device TEXT,
     to_device TEXT,
     kind TEXT NOT NULL,
     name TEXT NOT NULL DEFAULT '',
     size INTEGER NOT NULL DEFAULT 0,
     ok INTEGER NOT NULL DEFAULT 1,
     created_at TEXT NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS transfers_owner_created ON transfers(owner, created_at)`,
  `CREATE TABLE IF NOT EXISTS rate_limits (
     key TEXT PRIMARY KEY,
     count INTEGER NOT NULL,
     window_start INTEGER NOT NULL)`,
];

let client = null;
let ready = null;

export function db() {
  if (!client) {
    const url = process.env.TURSO_DATABASE_URL;
    if (!url) throw new Error("TURSO_DATABASE_URL is not set");
    client = createClient({ url, authToken: process.env.TURSO_AUTH_TOKEN || undefined });
  }
  return client;
}

export function ensureSchema() {
  if (!ready) {
    ready = db().batch(SCHEMA, "write").catch((e) => {
      ready = null;  // try again on the next request
      throw e;
    });
  }
  return ready;
}

// Close and forget the connection (tests).
export function resetDb() {
  if (client) client.close();
  client = null;
  ready = null;
}

export const nowIso = () => new Date().toISOString();
export const nowSec = () => Math.floor(Date.now() / 1000);
