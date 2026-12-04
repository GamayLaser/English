import { z } from "zod";
import { LEARNING_MODULES } from "./learning";

const base = {
  id: z.string().regex(/^[a-zA-Z0-9:_-]{1,96}$/),
  module: z.enum(LEARNING_MODULES),
  contentId: z.string().min(1).max(255), title: z.string().min(1).max(255),
  occurredAt: z.number().int().min(0).max(8_640_000_000_000_000),
};
export const learningEventSchema = z.discriminatedUnion("kind", [
  z.object({ ...base, kind: z.literal("activity"), endedAt: z.number().int().min(0) }).strict(),
  z.object({ ...base, kind: z.literal("assessment"), module: z.enum(["translation", "writing", "listening"]),
    score: z.number().int().min(0).max(100), verdict: z.enum(["acceptable", "needs_improvement"]),
    details: z.object({ prompt: z.string().max(20000).optional(), answer: z.string().max(20000).optional(), feedback: z.string().max(12000).optional(), kind: z.enum(["fresh", "review"]).optional() }).strict().optional(),
  }).strict(),
]).refine(event => event.kind !== "activity" || (event.endedAt > event.occurredAt && event.endedAt - event.occurredAt <= 60_000), { message: "活动记录须为不超过一分钟的有效区间" });
export const learningBatchSchema = z.object({ actorId: z.string().min(1).max(64), events: z.array(learningEventSchema).min(1).max(50) }).strict();
