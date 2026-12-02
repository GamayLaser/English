import type { AiSettings } from "./types";

/** API credentials live only in the deployment environment. */
export function loadAiSettings(): AiSettings {
  return { apiKey: "", model: "deepseek-v4-flash" };
}
