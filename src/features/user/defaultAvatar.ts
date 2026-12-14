/** Deterministic anime-style avatar per learner (DiceBear Adventurer). */
export function defaultAvatarUrl(userId: string): string {
  const seed = encodeURIComponent(userId || "guest");
  return `https://api.dicebear.com/9.x/adventurer/svg?seed=${seed}&backgroundColor=b6e3f4,c0aede,ffd5dc,ffdfbf`;
}