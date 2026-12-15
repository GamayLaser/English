/**
 * Module-level access control shared by the API (admin validation) and the web
 * app (navigation + route guard).
 *
 * Compatibility rules:
 * - Administrators always have every module.
 * - An empty, invalid or legacy value (the historic default
 *   ["cards","practice","reading","listening","writing","wrongbook"]) means
 *   "every module". Existing accounts therefore keep full access.
 * - "*" explicitly grants every module.
 * - Otherwise only the listed module ids are granted. "/today", "/review" and the personal
 *   pages (wrongbook, favourites, reports, downloads, updates) are always open.
 */
export const MENU_MODULES = [
  { id: "articles", label: "每日文章", paths: ["/articles"] },
  { id: "shows", label: "影视", paths: ["/shows", "/voa"] },
  { id: "reading", label: "小说精读", paths: ["/reading"] },
  { id: "podcasts", label: "播客", paths: ["/podcasts"] },
  { id: "american-english", label: "赖世雄", paths: ["/american-english"] },
  { id: "englishpod", label: "EnglishPod", paths: ["/englishpod"] },
  { id: "vocab", label: "词汇（单词/短语/句子）", paths: ["/words", "/phrases", "/sentences"] },
  { id: "practice", label: "翻译训练", paths: ["/practice"] },
  { id: "listening", label: "听写训练", paths: ["/listening"] },
  { id: "writing", label: "写作训练", paths: ["/writing"] },
] as const;

export type MenuModuleId = (typeof MENU_MODULES)[number]["id"];

export const ALL_MENU_IDS: MenuModuleId[] = MENU_MODULES.map((m) => m.id);

export const LEGACY_DEFAULT_MENUS = ["cards", "practice", "reading", "listening", "writing", "wrongbook"] as const;

/** Value stored for brand-new accounts. Kept identical to the legacy default so old clients stay compatible. */
export const DEFAULT_ALLOWED_MENUS_JSON = JSON.stringify(LEGACY_DEFAULT_MENUS);

const KNOWN = new Set<string>(ALL_MENU_IDS);

function isLegacyDefault(list: string[]): boolean {
  if (list.length !== LEGACY_DEFAULT_MENUS.length) return false;
  const set = new Set(list);
  return LEGACY_DEFAULT_MENUS.every((id) => set.has(id));
}

/** Parse a stored allowed_menus JSON text without throwing. */
export function parseAllowedMenus(raw: unknown): string[] {
  if (Array.isArray(raw)) return raw.filter((item): item is string => typeof item === "string");
  if (typeof raw !== "string") return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
}

/** Normalise an admin-submitted list into a stored list of known module ids ("*" for all). */
export function normalizeMenuSelection(list: readonly string[]): string[] {
  if (list.includes("*")) return ["*"];
  const picked = ALL_MENU_IDS.filter((id) => list.includes(id));
  return picked.length === ALL_MENU_IDS.length ? ["*"] : picked;
}

export function resolveAllowedModules(user: { role: string; allowedMenus?: readonly string[] | null } | null | undefined): Set<MenuModuleId> {
  if (!user) return new Set();
  const list = [...(user.allowedMenus ?? [])];
  if (user.role === "admin" || list.length === 0 || list.includes("*") || isLegacyDefault(list)) {
    return new Set(ALL_MENU_IDS);
  }
  const granted = new Set<MenuModuleId>();
  for (const id of list) {
    if (KNOWN.has(id)) granted.add(id as MenuModuleId);
    // Legacy ids that map onto current modules.
    if (id === "cards") granted.add("vocab");
  }
  // A list with only unknown ids is treated as unconfigured rather than as "no access".
  return granted.size ? granted : new Set(ALL_MENU_IDS);
}

export function moduleForPath(pathname: string): MenuModuleId | null {
  for (const mod of MENU_MODULES) {
    if (mod.paths.some((p) => pathname === p || pathname.startsWith(`${p}/`))) return mod.id;
  }
  return null;
}

export function canAccessPath(
  user: { role: string; allowedMenus?: readonly string[] | null } | null | undefined,
  pathname: string,
): boolean {
  if (pathname === "/admin" || pathname.startsWith("/admin/")) return user?.role === "admin";
  const mod = moduleForPath(pathname);
  if (!mod) return Boolean(user);
  return resolveAllowedModules(user).has(mod);
}
