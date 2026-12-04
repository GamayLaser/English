import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { NavLink, Outlet, useLocation } from "react-router";
import type { UserProfile } from "@shared/schemas";
import BrandLogo from "../components/ui/BrandLogo";
import { loadWrongBook } from "../features/english/storage";
import { installGlobalSpacebarPlayback } from "../features/media/spacebarPlayback";
import { replaceFailedPrivateWorkspaceWithCloud, retryFailedPrivateWorkspaceSaves, subscribePrivateWorkspaceSyncErrors, type WorkspaceStorageMode } from "../features/persistence/privateWorkspaceStore";
import { loadVocabProgress } from "../features/vocab/vocabStore";
import type { Theme, ThemeColors } from "../types";

type NavItem = { to: string; label: string; icon: ReactNode };

const ICONS = {
  today: (
    <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
      <rect x="3" y="4" width="18" height="18" rx="2" />
      <path d="M16 2v4M8 2v4M3 10h18M9 15l2 2 4-4" />
    </svg>
  ),
  shows: (
    <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
      <rect x="2" y="4" width="20" height="14" rx="2.5" />
      <path d="M8 21h8M12 18v3M10 8.5l5 3-5 3v-6z" />
    </svg>
  ),
  podcasts: (
    <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
      <circle cx="12" cy="11" r="2" />
      <path d="M16.24 7.76a6 6 0 0 1 0 8.48M7.76 16.24a6 6 0 0 1 0-8.48" />
      <path d="M19.07 4.93a10 10 0 0 1 0 14.14M4.93 19.07a10 10 0 0 1 0-14.14" />
      <path d="M12 13v8" />
    </svg>
  ),
  reading: (
    <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
      <path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z" />
      <path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z" />
    </svg>
  ),
  word: (
    <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
      <rect x="3" y="5" width="14" height="16" rx="2" />
      <path d="M7 5V3.5A1.5 1.5 0 0 1 8.5 2H19a2 2 0 0 1 2 2v13a1.5 1.5 0 0 1-1.5 1.5H17" />
      <path d="M7 11h6M7 15h4" />
    </svg>
  ),
  phrase: (
    <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
      <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
      <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
    </svg>
  ),
  sentence: (
    <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
      <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
      <path d="M8 9h8M8 13h5" />
    </svg>
  ),
  practice: (
    <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
      <path d="m5 8 6 6M4 14l6-6 2-3M2 5h12M7 2h1M22 22l-5-10-5 10M14 18h6" />
    </svg>
  ),
  listening: (
    <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
      <path d="M3 14h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a9 9 0 0 1 18 0v7a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3" />
    </svg>
  ),
  writing: (
    <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
      <path d="M12 20h9" />
      <path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z" />
    </svg>
  ),
  wrongbook: (
    <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
      <path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z" />
      <path d="M12 9v4M12 17h.01" />
    </svg>
  ),
  reports: (
    <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
      <path d="M18 20V10M12 20V4M6 20v-6" />
    </svg>
  ),
  train: (
    <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
      <path d="M9 11l3 3L22 4" />
      <path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" />
    </svg>
  ),
  mine: (
    <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21a8 8 0 0 1 16 0" />
    </svg>
  ),
  library: (
    <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
      <path d="M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.93a2 2 0 0 1-1.66-.9l-.82-1.2A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13c0 1.1.9 2 2 2Z" />
    </svg>
  ),
  sun: (
    <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
    </svg>
  ),
  moon: (
    <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
      <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />
    </svg>
  ),
};

const NAV_GROUPS: Array<{ title: string; icon: ReactNode; items: NavItem[] }> = [
  {
    title: "今日",
    icon: ICONS.today,
    items: [{ to: "/today", label: "今日", icon: ICONS.today }],
  },
  {
    title: "小说",
    icon: ICONS.reading,
    items: [{ to: "/reading", label: "小说", icon: ICONS.reading }],
  },
  {
    title: "美剧",
    icon: ICONS.shows,
    items: [{ to: "/shows", label: "美剧", icon: ICONS.shows }],
  },
  {
    title: "播客",
    icon: ICONS.podcasts,
    items: [{ to: "/podcasts", label: "播客", icon: ICONS.podcasts }],
  },
  {
    title: "词汇",
    icon: ICONS.word,
    items: [
      { to: "/words", label: "单词", icon: ICONS.word },
      { to: "/phrases", label: "词组", icon: ICONS.phrase },
      { to: "/sentences", label: "句子", icon: ICONS.sentence },
    ],
  },
  {
    title: "训练",
    icon: ICONS.train,
    items: [
      { to: "/practice", label: "翻译", icon: ICONS.practice },
      { to: "/listening", label: "听写", icon: ICONS.listening },
      { to: "/writing", label: "写作", icon: ICONS.writing },
    ],
  },
  {
    title: "我的",
    icon: ICONS.mine,
    items: [
      { to: "/wrongbook", label: "错题", icon: ICONS.wrongbook },
      { to: "/reports", label: "报告", icon: ICONS.reports },
      { to: "/library", label: "题库", icon: ICONS.library },
    ],
  },
];

const NAV_ITEMS: NavItem[] = NAV_GROUPS.flatMap((g) => g.items);

const MOBILE_NAV_GROUPS: Array<{ title: string; items: NavItem[] }> = [
  {
    title: "今日",
    items: [{ to: "/today", label: "今日", icon: ICONS.today }],
  },
  {
    title: "精读与视听",
    items: [
      { to: "/reading", label: "小说", icon: ICONS.reading },
      { to: "/shows", label: "美剧", icon: ICONS.shows },
      { to: "/podcasts", label: "播客", icon: ICONS.podcasts },
    ],
  },
  {
    title: "词汇",
    items: [
      { to: "/words", label: "单词", icon: ICONS.word },
      { to: "/phrases", label: "词组", icon: ICONS.phrase },
      { to: "/sentences", label: "句子", icon: ICONS.sentence },
    ],
  },
  {
    title: "训练",
    items: [
      { to: "/practice", label: "翻译", icon: ICONS.practice },
      { to: "/listening", label: "听写", icon: ICONS.listening },
      { to: "/writing", label: "写作", icon: ICONS.writing },
    ],
  },
  {
    title: "我的",
    items: [
      { to: "/wrongbook", label: "错题", icon: ICONS.wrongbook },
      { to: "/reports", label: "报告", icon: ICONS.reports },
      { to: "/library", label: "题库", icon: ICONS.library },
    ],
  },
];

const MOBILE_NAV_ITEMS: NavItem[] = MOBILE_NAV_GROUPS.flatMap((g) => g.items);

function DesktopNavMenu({
  title,
  icon,
  items,
  active,
  open,
  badge,
  onToggle,
  onClose,
}: {
  title: string;
  icon: ReactNode;
  items: NavItem[];
  active: boolean;
  open: boolean;
  badge?: number;
  onToggle: () => void;
  onClose: () => void;
}) {
  const buttonRef = useRef<HTMLButtonElement>(null);
  const [box, setBox] = useState<{ top: number; left: number } | null>(null);

  useEffect(() => {
    if (!open) return;
    const place = () => {
      const rect = buttonRef.current?.getBoundingClientRect();
      if (!rect) return;
      const headerBottom = buttonRef.current?.closest("header")?.getBoundingClientRect().bottom ?? rect.bottom;
      setBox({ top: Math.max(rect.bottom, headerBottom) + 6, left: rect.left });
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open]);

  return (
    <div className="relative" data-nav-menu>
      <button
        ref={buttonRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={onToggle}
        className={`inline-flex items-center gap-1.5 px-2 xl:px-2.5 py-1.5 rounded-lg text-[13px] font-medium whitespace-nowrap cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 ${active ? "zen-nav-active" : ""}`}
        style={active ? undefined : { color: "var(--text-secondary)" }}
      >
        <span className="shrink-0 opacity-85">{icon}</span>
        <span>{title}</span>
        {badge ? (
          <span className="rounded-full px-1.5 py-0.5 text-[10px] font-semibold zen-tnum leading-none" style={{ background: "var(--accent-secondary-soft)", color: "var(--accent-secondary)" }}>
            {badge}
          </span>
        ) : null}
      </button>
      {open && box && createPortal(
        <div
          role="menu"
          data-nav-menu
          className="fixed z-[80] min-w-36 rounded-xl p-1.5 shadow-lg"
          style={{ top: box.top, left: box.left, background: "var(--bg-surface)", border: "1px solid var(--border-subtle)" }}
        >
          {items.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              role="menuitem"
              className={({ isActive }) => `flex items-center gap-2 rounded-lg px-3 py-2 text-sm ${isActive ? "zen-nav-active" : ""}`}
              style={({ isActive }) => (isActive ? undefined : { color: "var(--text-secondary)" })}
              onClick={onClose}
            >
              <span className="shrink-0 opacity-85">{item.icon}</span>
              <span>{item.label}</span>
            </NavLink>
          ))}
        </div>,
        document.body,
      )}
    </div>
  );
}

type AppShellProps = {
  theme: Theme;
  colors: ThemeColors;
  user?: UserProfile | null;
  storageMode?: WorkspaceStorageMode | "loading";
  onLogout?: () => void;
  onToggleTheme: () => void;
};

function readLearningStats() {
  const vocab = loadVocabProgress();
  const wrongPending = loadWrongBook().filter((item) => item.lastVerdict !== "acceptable").length;
  return {
    mastered: vocab.mastered.size,
    wrongPending,
  };
}

export default function AppShell({ theme, colors: _colors, user, storageMode = "loading", onLogout, onToggleTheme }: AppShellProps) {
  const [stats, setStats] = useState(readLearningStats);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [openGroup, setOpenGroup] = useState<string | null>(null);
  const [syncNotice, setSyncNotice] = useState("");
  const location = useLocation();
  const vocabRoute = location.pathname.startsWith("/words") || location.pathname.startsWith("/phrases") || location.pathname.startsWith("/sentences");
  const activeNav =
    MOBILE_NAV_ITEMS.find((item) => location.pathname.startsWith(item.to)) ?? MOBILE_NAV_ITEMS[0];

  useEffect(() => {
    setMobileMenuOpen(false);
    setOpenGroup(null);
  }, [location.pathname]);

  useEffect(() => {
    if (!openGroup) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest("[data-nav-menu]")) return;
      setOpenGroup(null);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpenGroup(null);
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [openGroup]);

  useEffect(() => {
    if (!mobileMenuOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMobileMenuOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mobileMenuOpen]);

  useEffect(() => {
    const refresh = () => setStats(readLearningStats());
    refresh();
    window.addEventListener("workspace:stats-updated", refresh);
    return () => window.removeEventListener("workspace:stats-updated", refresh);
  }, [user?.id]);

  useEffect(() => installGlobalSpacebarPlayback(), []);

  useEffect(() => subscribePrivateWorkspaceSyncErrors((message) => setSyncNotice(message)), []);

  return (
    <div
      className="h-screen w-screen overflow-hidden flex flex-col"
      style={{ background: "var(--bg-canvas)", color: "var(--text-primary)" }}
    >
      {/* Minimal Top Navigation Bar */}
      <header
        className="app-shell-header no-print shrink-0 border-b px-3.5 md:px-6 zen-glass"
        style={{
          background: "var(--bg-surface)",
          borderColor: "var(--border-subtle)",
        }}
      >
        <div className="mx-auto max-w-[1440px] flex items-center justify-between gap-2.5 h-[52px] lg:h-14">
          {/* Brand */}
          <NavLink to="/today" className="flex items-center gap-2 shrink-0">
            <BrandLogo size={26} />
            <span
              className="text-[18px] font-semibold tracking-tight leading-none -translate-y-[1px]"
              style={{ fontFamily: "var(--font-serif)", color: "var(--text-primary)" }}
            >
              Cadence
            </span>
          </NavLink>

          {/* Desktop Horizontal Nav Links */}
          <nav className="hidden lg:flex items-center gap-0.5 overflow-visible py-1">
            {NAV_GROUPS.map((group) => {
              const groupActive = group.title === "词汇"
                ? vocabRoute
                : group.items.some((item) => location.pathname.startsWith(item.to));
              if (group.items.length === 1) {
                const item = group.items[0];
                return (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    className={`relative inline-flex items-center gap-1.5 px-2 xl:px-2.5 py-1.5 rounded-lg text-[13px] font-medium whitespace-nowrap transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 ${groupActive ? "zen-nav-active" : "hover:opacity-85"}`}
                    style={groupActive ? undefined : { color: "var(--text-secondary)" }}
                  >
                    <span className="shrink-0 opacity-85">{item.icon}</span>
                    <span>{item.label}</span>
                  </NavLink>
                );
              }
              return (
                <DesktopNavMenu
                  key={group.title}
                  title={group.title}
                  icon={group.icon}
                  items={group.items}
                  active={groupActive}
                  open={openGroup === group.title}
                  badge={group.title === "我的" ? stats.wrongPending : 0}
                  onToggle={() => setOpenGroup((current) => (current === group.title ? null : group.title))}
                  onClose={() => setOpenGroup(null)}
                />
              );
            })}
          </nav>

          {/* Right Controls: Mobile Menu Switcher + Stats Pill + Theme Toggle + Auth */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              aria-expanded={mobileMenuOpen}
              aria-label={mobileMenuOpen ? "关闭导航菜单" : "打开导航菜单"}
              className="lg:hidden inline-flex items-center justify-center gap-1.5 h-8 rounded-xl px-2.5 text-xs font-semibold cursor-pointer transition-colors"
              style={{
                background: mobileMenuOpen ? "var(--accent-soft)" : "var(--bg-subtle)",
                color: mobileMenuOpen ? "var(--accent-primary)" : "var(--text-primary)",
              }}
            >
              <span className="opacity-85">{activeNav.icon}</span>
              <span>{activeNav.label}</span>
              {stats.wrongPending > 0 && (
                <span
                  className="h-1.5 w-1.5 rounded-full"
                  style={{ background: "var(--accent-secondary)" }}
                />
              )}
              <svg
                width="12"
                height="12"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                className={`transition-transform duration-200 ${mobileMenuOpen ? "rotate-180" : ""}`}
              >
                <path d="m6 9 6 6 6-6" />
              </svg>
            </button>

            <span
              className="hidden xl:inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium zen-tnum"
              style={{ background: "var(--bg-subtle)", color: "var(--text-secondary)" }}
              title="已掌握词卡数"
            >
              已掌握 {stats.mastered}
            </span>

            <button
              type="button"
              onClick={onToggleTheme}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl h-8 w-8 lg:w-auto lg:px-2.5 text-xs font-medium transition-colors hover:opacity-85 cursor-pointer"
              style={{ background: "var(--bg-subtle)", color: "var(--text-secondary)" }}
              title={theme === "dark" ? "切换到白昼英伦书房" : "切换到暗夜影院模式"}
              aria-label="切换主题"
            >
              {theme === "dark" ? ICONS.sun : ICONS.moon}
              <span className="hidden lg:inline">{theme === "dark" ? "白昼" : "暗夜"}</span>
            </button>

            {user ? (
              <>
                {user.role === "admin" && (
                  <NavLink
                    to="/admin"
                    className={({ isActive }) =>
                      `inline-flex items-center justify-center h-8 rounded-xl px-2.5 text-xs font-semibold whitespace-nowrap transition-colors ${
                        isActive ? "zen-nav-active" : ""
                      }`
                    }
                    style={({ isActive }) =>
                      isActive
                        ? undefined
                        : { background: "var(--accent-soft)", color: "var(--accent-primary)" }
                    }
                    title="管理已注册用户"
                  >
                    用户管理
                  </NavLink>
                )}
                <button
                  type="button"
                  onClick={onLogout}
                  className="inline-flex items-center justify-center h-8 rounded-xl px-2.5 text-xs font-medium cursor-pointer"
                  style={{ background: "var(--bg-subtle)", color: "var(--text-muted)" }}
                  title={`当前账号：${user.username}`}
                >
                  退出
                </button>
              </>
            ) : (
              <NavLink
                to="/login"
                className="inline-flex items-center justify-center h-8 rounded-xl px-2.5 text-xs font-semibold whitespace-nowrap"
                style={{ background: "var(--accent-soft)", color: "var(--accent-primary)" }}
              >
                登录
              </NavLink>
            )}
          </div>
        </div>
      </header>

      {/* Mobile / Tablet Grouped Menu Drawer */}
      {mobileMenuOpen &&
        typeof document !== "undefined" &&
        createPortal(
          <div className="lg:hidden fixed inset-0 top-[53px] z-50">
            <button
              type="button"
              aria-label="关闭导航菜单"
              onClick={() => setMobileMenuOpen(false)}
              className="absolute inset-0 cursor-pointer"
              style={{ background: "rgba(0, 0, 0, 0.35)" }}
            />
            <nav
              aria-label="全站导航"
              className="relative mx-3 mt-2 max-h-[calc(100dvh-72px)] overflow-y-auto rounded-2xl p-4 shadow-xl zen-card space-y-4"
              style={{ background: "var(--bg-surface)", border: "1px solid var(--border-subtle)" }}
            >
              <div
                className="flex items-center justify-between rounded-xl px-3 py-2 text-xs"
                style={{ background: "var(--bg-subtle)", color: "var(--text-secondary)" }}
              >
                <span className="zen-tnum">已掌握词卡 <strong style={{ color: "var(--accent-primary)" }}>{stats.mastered}</strong></span>
                {stats.wrongPending > 0 ? (
                  <span className="zen-tnum" style={{ color: "var(--accent-secondary)" }}>
                    待复习错题 {stats.wrongPending} 道
                  </span>
                ) : (
                  <span>今日学习节奏良好</span>
                )}
              </div>

              {MOBILE_NAV_GROUPS.map((group) => (
                <div key={group.title} className="space-y-2">
                  <p
                    className="px-1 text-[11px] font-semibold tracking-[0.14em] uppercase"
                    style={{ color: "var(--text-muted)" }}
                  >
                    {group.title}
                  </p>
                  <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
                    {group.items.map((item) => (
                      <NavLink
                        key={item.to}
                        to={item.to}
                        onClick={() => setMobileMenuOpen(false)}
                        className={({ isActive }) =>
                          `relative flex items-center justify-center gap-1.5 rounded-xl px-2.5 py-2.5 text-xs font-medium transition-colors ${
                            isActive ? "zen-nav-active" : ""
                          }`
                        }
                        style={({ isActive }) =>
                          isActive
                            ? undefined
                            : { background: "var(--bg-subtle)", color: "var(--text-secondary)" }
                        }
                      >
                        <span className="shrink-0 opacity-85">{item.icon}</span>
                        <span>{item.label}</span>
                        {item.to === "/wrongbook" && stats.wrongPending > 0 && (
                          <span
                            className="rounded-full px-1.5 py-0.5 text-[10px] font-semibold zen-tnum leading-none"
                            style={{ background: "var(--accent-secondary-soft)", color: "var(--accent-secondary)" }}
                          >
                            {stats.wrongPending}
                          </span>
                        )}
                      </NavLink>
                    ))}
                  </div>
                </div>
              ))}
              {user?.role === "admin" && (
                <div className="pt-1 border-t" style={{ borderColor: "var(--border-subtle)" }}>
                  <NavLink
                    to="/admin"
                    onClick={() => setMobileMenuOpen(false)}
                    className={({ isActive }) =>
                      `flex items-center justify-center rounded-xl px-3 py-2.5 text-xs font-semibold transition-colors ${
                        isActive ? "zen-nav-active" : ""
                      }`
                    }
                    style={({ isActive }) =>
                      isActive
                        ? undefined
                        : { background: "var(--accent-soft)", color: "var(--accent-primary)" }
                    }
                  >
                    管理员 · 注册用户管理
                  </NavLink>
                </div>
              )}
            </nav>
          </div>,
          document.body,
        )}

      {syncNotice && storageMode === "remote" && (
        <div
          className="no-print shrink-0 px-4 py-1.5 text-center text-xs"
          style={{ background: "var(--accent-secondary-soft)", color: "var(--accent-secondary)" }}
        >
          {syncNotice}
          {syncNotice.includes("另一台设备") && (
            <span className="ml-3 inline-flex gap-2">
              <button type="button" className="underline" onClick={() => retryFailedPrivateWorkspaceSaves()}>继续用本机</button>
              <button type="button" className="underline" onClick={() => void replaceFailedPrivateWorkspaceWithCloud()}>改用云端</button>
            </span>
          )}
        </div>
      )}

      {/* Main Content */}
      <main className="flex-1 overflow-y-auto min-w-0">
        <div className="w-full px-3 py-3 sm:px-4 sm:py-4 md:px-7 md:py-6">
          <Outlet />
        </div>
      </main>
    </div>
  );
}
