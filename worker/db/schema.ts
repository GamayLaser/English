import { bigint, boolean, datetime, index, int, longtext, mysqlEnum, mysqlTable, primaryKey, uniqueIndex, varchar } from "drizzle-orm/mysql-core";

export const users = mysqlTable(
  "users",
  {
    id: varchar("id", { length: 64 }).primaryKey(),
    username: varchar("username", { length: 255 }).notNull(),
    usernameNormalized: varchar("username_normalized", { length: 255 }).notNull(),
    passwordHash: varchar("password_hash", { length: 255 }).notNull(),
    role: mysqlEnum("role", ["admin", "member"]).notNull().default("member"),
    isEnabled: boolean("is_enabled").notNull().default(true),
    allowedMenus: longtext("allowed_menus")
      .notNull()
      .default('["cards","practice","reading","listening","writing","wrongbook"]'),
    createdAt: datetime("created_at", { mode: "date", fsp: 3 }).notNull(),
    updatedAt: datetime("updated_at", { mode: "date", fsp: 3 }).notNull(),
  },
  (table) => [uniqueIndex("users_username_normalized_idx").on(table.usernameNormalized)],
);

export const sessions = mysqlTable(
  "sessions",
  {
    id: varchar("id", { length: 64 }).primaryKey(),
    userId: varchar("user_id", { length: 64 })
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: varchar("token_hash", { length: 128 }).notNull(),
    expiresAt: datetime("expires_at", { mode: "date", fsp: 3 }).notNull(),
    lastUsedAt: datetime("last_used_at", { mode: "date", fsp: 3 }).notNull(),
    createdAt: datetime("created_at", { mode: "date", fsp: 3 }).notNull(),
  },
  (table) => [
    uniqueIndex("sessions_token_hash_idx").on(table.tokenHash),
    index("sessions_user_id_idx").on(table.userId),
  ],
);

// One JSON document per learner and key. A new feature adds a record_key
// (for example english:wrongbook-v3) under namespace "workspace"; it does not need a new table.
export const privateRecords = mysqlTable(
  "private_records",
  {
    id: varchar("id", { length: 64 }).primaryKey(),
    userId: varchar("user_id", { length: 64 })
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    namespace: varchar("namespace", { length: 128 }).notNull(),
    recordKey: varchar("record_key", { length: 255 }).notNull(),
    value: longtext("value").notNull().default("{}"),
    version: int("version").notNull().default(1),
    createdAt: datetime("created_at", { mode: "date", fsp: 3 }).notNull(),
    updatedAt: datetime("updated_at", { mode: "date", fsp: 3 }).notNull(),
  },
  (table) => [
    uniqueIndex("private_records_unique_idx").on(table.userId, table.namespace, table.recordKey),
    index("private_records_user_ns_idx").on(table.userId, table.namespace),
  ],
);

export const aiUsageLogs = mysqlTable(
  "ai_usage_logs",
  {
    id: varchar("id", { length: 64 }).primaryKey(),
    userId: varchar("user_id", { length: 64 }).references(() => users.id, { onDelete: "set null" }),
    feature: varchar("feature", { length: 64 }).notNull(),
    status: mysqlEnum("status", ["success", "error", "rate_limited"]).notNull(),
    durationMs: int("duration_ms"),
    inputTokens: int("input_tokens"),
    outputTokens: int("output_tokens"),
    createdAt: datetime("created_at", { mode: "date", fsp: 3 }).notNull(),
  },
  (table) => [index("ai_usage_logs_user_created_idx").on(table.userId, table.createdAt)],
);

export const inviteCodes = mysqlTable(
  "invite_codes",
  {
    code: varchar("code", { length: 64 }).primaryKey(),
    note: varchar("note", { length: 255 }).notNull().default(""),
    maxUses: int("max_uses").notNull().default(1),
    usedCount: int("used_count").notNull().default(0),
    disabled: boolean("disabled").notNull().default(false),
    expiresAt: datetime("expires_at", { mode: "date", fsp: 3 }),
    lastUsedAt: datetime("last_used_at", { mode: "date", fsp: 3 }),
    createdBy: varchar("created_by", { length: 64 }),
    createdAt: datetime("created_at", { mode: "date", fsp: 3 }).notNull(),
  },
  (table) => [index("invite_codes_created_idx").on(table.createdAt)],
);

export const learningEvents = mysqlTable("learning_events", {
  id: varchar("id", { length: 96 }).notNull(),
  userId: varchar("user_id", { length: 64 }).notNull().references(() => users.id, { onDelete: "cascade" }),
  kind: varchar("kind", { length: 16 }).notNull(),
  module: varchar("module", { length: 24 }).notNull(),
  contentId: varchar("content_id", { length: 255 }).notNull(),
  title: varchar("title", { length: 255 }).notNull(),
  occurredAt: bigint("occurred_at", { mode: "number" }).notNull(),
  endedAt: bigint("ended_at", { mode: "number" }),
  score: int("score"),
  verdict: varchar("verdict", { length: 32 }),
  details: longtext("details"),
}, table => [primaryKey({ columns: [table.userId, table.id] }), index("learning_events_user_time_idx").on(table.userId, table.occurredAt)]);
