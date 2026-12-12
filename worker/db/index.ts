import { eq } from "drizzle-orm";
import { drizzle, type MySql2Database } from "drizzle-orm/mysql2";
import mysql from "mysql2/promise";
import { hashPassword } from "../services/crypto";
import * as schema from "./schema";

export type AppDb = MySql2Database<typeof schema>;

let database: AppDb | null = null;

export function getDb(): AppDb | null {
  return database;
}

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS users (
  id VARCHAR(64) PRIMARY KEY,
  username VARCHAR(255) NOT NULL,
  username_normalized VARCHAR(255) NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  role ENUM('admin', 'member') NOT NULL DEFAULT 'member',
  is_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  allowed_menus LONGTEXT NOT NULL DEFAULT '["cards","practice","reading","listening","writing","wrongbook"]',
  created_at DATETIME(3) NOT NULL,
  updated_at DATETIME(3) NOT NULL,
  UNIQUE KEY users_username_normalized_idx (username_normalized)
);

CREATE TABLE IF NOT EXISTS sessions (
  id VARCHAR(64) PRIMARY KEY,
  user_id VARCHAR(64) NOT NULL,
  token_hash VARCHAR(128) NOT NULL,
  expires_at DATETIME(3) NOT NULL,
  last_used_at DATETIME(3) NOT NULL,
  created_at DATETIME(3) NOT NULL,
  UNIQUE KEY sessions_token_hash_idx (token_hash),
  KEY sessions_user_id_idx (user_id),
  CONSTRAINT sessions_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS private_records (
  id VARCHAR(64) PRIMARY KEY,
  user_id VARCHAR(64) NOT NULL,
  namespace VARCHAR(128) NOT NULL,
  record_key VARCHAR(255) NOT NULL,
  value LONGTEXT NOT NULL,
  version INT NOT NULL DEFAULT 1,
  created_at DATETIME(3) NOT NULL,
  updated_at DATETIME(3) NOT NULL,
  UNIQUE KEY private_records_unique_idx (user_id, namespace, record_key),
  KEY private_records_user_ns_idx (user_id, namespace),
  CONSTRAINT private_records_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS ai_usage_logs (
  id VARCHAR(64) PRIMARY KEY,
  user_id VARCHAR(64) NULL,
  feature VARCHAR(64) NOT NULL,
  status ENUM('success', 'error', 'rate_limited') NOT NULL,
  duration_ms INT NULL,
  input_tokens INT NULL,
  output_tokens INT NULL,
  created_at DATETIME(3) NOT NULL,
  KEY ai_usage_logs_user_created_idx (user_id, created_at),
  CONSTRAINT ai_usage_logs_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS invite_codes (
  code VARCHAR(64) PRIMARY KEY,
  note VARCHAR(255) NOT NULL DEFAULT '',
  max_uses INT NOT NULL DEFAULT 1,
  used_count INT NOT NULL DEFAULT 0,
  disabled BOOLEAN NOT NULL DEFAULT FALSE,
  expires_at DATETIME(3) NULL,
  last_used_at DATETIME(3) NULL,
  created_by VARCHAR(64) NULL,
  created_at DATETIME(3) NOT NULL,
  KEY invite_codes_created_idx (created_at)
);

CREATE TABLE IF NOT EXISTS learning_events (
  id VARCHAR(96) NOT NULL,
  user_id VARCHAR(64) NOT NULL,
  kind VARCHAR(16) NOT NULL,
  module VARCHAR(24) NOT NULL,
  content_id VARCHAR(255) NOT NULL,
  title VARCHAR(255) NOT NULL,
  occurred_at BIGINT NOT NULL,
  ended_at BIGINT NULL,
  score INT NULL,
  verdict VARCHAR(32) NULL,
  details LONGTEXT NULL,
  PRIMARY KEY (user_id, id),
  KEY learning_events_user_time_idx (user_id, occurred_at),
  CONSTRAINT learning_events_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
`;

async function ensureMysqlSchema(pool: mysql.Pool): Promise<void> {
  const statements = SCHEMA_SQL.split(/;\s*\n/).map((statement) => statement.trim()).filter(Boolean);
  for (const statement of statements) {
    await pool.query(statement);
  }
}

export async function initDb(databaseUrl: string | undefined): Promise<void> {
  if (!databaseUrl) return;
  try {
    const pool = mysql.createPool({
      uri: databaseUrl,
      waitForConnections: true,
      connectionLimit: 10,
      enableKeepAlive: true,
      keepAliveInitialDelay: 10_000,
      connectTimeout: 8_000,
    });
    await pool.query("SELECT 1");
    await ensureMysqlSchema(pool);
    database = drizzle(pool, { schema, mode: "default" });
  } catch (error) {
    database = null;
    const message = error instanceof Error ? error.message : String(error);
    console.error(`MySQL 不可用，学习记录继续保存在浏览器。${message}`);
  }
}

export async function ensureAdminUser(username?: string, password?: string): Promise<void> {
  if (!database || !username) return;
  const trimmed = username.trim();
  if (trimmed.length < 3) return;
  const normalized = trimmed.toLowerCase();
  const now = new Date();
  const existing = await database
    .select({ id: schema.users.id, role: schema.users.role, isEnabled: schema.users.isEnabled })
    .from(schema.users)
    .where(eq(schema.users.usernameNormalized, normalized))
    .limit(1);

  if (existing.length > 0) {
    const current = existing[0];
    if (current.role !== "admin" || !current.isEnabled) {
      await database
        .update(schema.users)
        .set({ role: "admin", isEnabled: true, updatedAt: now })
        .where(eq(schema.users.id, current.id));
    }
    return;
  }

  if (!password || password.length < 8) return;
  const passwordHash = await hashPassword(password);
  await database.insert(schema.users).values({
    id: crypto.randomUUID(),
    username: trimmed,
    usernameNormalized: normalized,
    passwordHash,
    role: "admin",
    isEnabled: true,
    allowedMenus: '["cards","practice","reading","listening","writing","wrongbook"]',
    createdAt: now,
    updatedAt: now,
  });
}
