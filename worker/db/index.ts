import { drizzle, type MySql2Database } from "drizzle-orm/mysql2";
import mysql from "mysql2/promise";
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
  allowed_menus LONGTEXT NOT NULL,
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
`;

async function ensureMysqlSchema(pool: mysql.Pool): Promise<void> {
  const statements = SCHEMA_SQL.split(/;\s*\n/).map((statement) => statement.trim()).filter(Boolean);
  for (const statement of statements) {
    await pool.query(statement);
  }
  await pool.query(
    `INSERT IGNORE INTO users (id, username, username_normalized, password_hash, role, is_enabled, allowed_menus, created_at, updated_at)
     VALUES ('dev-user', 'dev', 'dev', 'disabled-during-dev', 'admin', 1, '["cards","practice","reading","listening","writing","wrongbook"]', '1970-01-01 00:00:00.000', '1970-01-01 00:00:00.000')`,
  );
}

export async function initDb(databaseUrl: string | undefined): Promise<void> {
  if (!databaseUrl) return;
  try {
    const pool = mysql.createPool(databaseUrl);
    await pool.query("SELECT 1");
    await ensureMysqlSchema(pool);
    database = drizzle(pool, { schema, mode: "default" });
  } catch (error) {
    database = null;
    const message = error instanceof Error ? error.message : String(error);
    console.error(`MySQL 不可用，学习记录继续保存在浏览器。${message}`);
  }
}
