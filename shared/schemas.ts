import { z } from "zod";

const COMMON_WEAK_PASSWORDS = new Set([
  "12345678",
  "123456789",
  "1234567890",
  "password",
  "password123",
  "qwertyui",
  "qwerty123",
  "admin123",
  "admin1234",
  "letmein1",
  "welcome1",
  "abc12345",
  "11111111",
  "00000000",
  "iloveyou",
]);

function isStrongEnoughPassword(value: string) {
  return !COMMON_WEAK_PASSWORDS.has(value.trim().toLowerCase());
}

export const loginInputSchema = z.object({
  username: z.string().trim().min(3).max(64),
  password: z.string().min(8).max(256),
});

export const registerInputSchema = z.object({
  username: z.string().trim().min(3).max(64),
  password: z.string().min(8).max(256).refine(isStrongEnoughPassword, {
    message: "密码过于简单，请换一个更复杂的密码",
  }),
  inviteCode: z.string().trim().max(64).optional(),
});

export const privateRecordUpsertSchema = z.object({
  value: z.unknown(),
  version: z.number().int().min(0).max(2_147_483_646),
});

export const aiChatInputSchema = z.object({
  maxTokens: z.number().int().min(1).max(1_500).default(900),
  messages: z
    .array(
      z.object({
        role: z.enum(["system", "user"]),
        content: z.string().min(1).max(12_000),
      }),
    )
    .min(1)
    .max(2),
  responseFormat: z.enum(["json_object"]).nullable().optional().default(null),
});

const allowedMenusSchema = z.array(z.string().trim().min(1).max(32)).max(32);

export const adminCreateUserSchema = z.object({
  username: z.string().trim().min(3).max(64),
  password: z.string().min(8).max(256).refine(isStrongEnoughPassword, {
    message: "密码过于简单，请换一个更复杂的密码",
  }),
  role: z.enum(["admin", "member"]).optional().default("member"),
  allowedMenus: allowedMenusSchema.optional(),
}).strict();

export const adminCreateInviteSchema = z.object({
  maxUses: z.number().int().min(1).max(500).optional().default(1),
  expiresInDays: z.number().int().min(0).max(365).optional().default(14),
  note: z.string().trim().max(120).optional().default(""),
  count: z.number().int().min(1).max(20).optional().default(1),
}).strict();

export type AdminInviteSummary = {
  code: string;
  note: string;
  maxUses: number;
  usedCount: number;
  disabled: boolean;
  expiresAt: string | null;
  lastUsedAt: string | null;
  createdAt: string;
};

export type AuthConfig = {
  authRequired: boolean;
  registrationOpen: boolean;
  inviteRequired: boolean;
};

export const adminUpdateUserSchema = z.object({
  isEnabled: z.boolean().optional(),
  role: z.enum(["admin", "member"]).optional(),
  password: z.string().min(8).max(256).refine(isStrongEnoughPassword, {
    message: "密码过于简单，请换一个更复杂的密码",
  }).optional(),
  allowedMenus: allowedMenusSchema.optional(),
}).strict().refine(value => Object.values(value).some(item => item !== undefined), {
  message: "至少提供一项用户状态、权限或新密码",
});

export type AdminUserSummary = {
  id: string;
  username: string;
  role: "admin" | "member";
  isEnabled: boolean;
  createdAt: string;
  updatedAt: string;
  lastActiveAt: string | null;
  lastSyncAt: string | null;
  recordCount: number;
  allowedMenus: string[];
};

export type UserProfile = {
  id: string;
  username: string;
  role: "admin" | "member";
  allowedMenus: string[];
};

export type VocabCategoryMeta = {
  id: string;
  nameEn: string;
  nameZh?: string;
  icon: string;
  description: string;
  group: string;
  count: number;
  /** 主题分组（数据驱动的分类体系），见 scripts/vocab-clean-and-score.py */
  theme?: string;
  themeLabel?: string;
  themeOrder?: number;
  wordCount?: number;
  phraseCount?: number;
  sentenceCount?: number;
  difficultyAvg?: number;
  /** 情景句子的场景顺序 */
  scenes?: string[];
};

export type VocabEntry = {
  id: string;
  category: string;
  entryType?: "word" | "sentence";
  cardMode?: "word" | "phrase" | "sentence";
  word: string;
  pos?: string;
  definition: string;
  /** 单词/短语的中文释义（仅词条本身，非英英释义） */
  meaningZh?: string;
  sentenceZh?: string;
  aliases?: string[];
  legacyIds?: string[];
  legacyDefinitions?: string[];
  sentence?: string;
  topic?: string;
  context?: string[];
  imageId?: string;
  imageStatus?: string;
  audioText?: string;
  exampleAudio?: string;
  audioUrl?: string;
  audioStartSec?: number;
  audioEndSec?: number;
  pattern?: string;
  usage?: string;
  subtopic?: string;
  /** 1–100 难度分，越大越难 */
  difficultyScore?: number;
  difficultyBand?: "入门" | "基础" | "进阶" | "高阶";
};
