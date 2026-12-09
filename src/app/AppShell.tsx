import { navigationIcons as ICONS } from "../components/ui/navigationIcons";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { NavLink, Outlet, useLocation } from "react-router";
import type { UserProfile } from "@shared/schemas";
import BrandLogo from "../components/ui/BrandLogo";
import { loadWrongBook } from "../features/english/storage";
import { installGlobalSpacebarPlayback } from "../features/media/spacebarPlayback";
import { getApiOrigin, isNativeApp, setApiOrigin } from "../features/native/nativeApp";
import { replaceFailedPrivateWorkspaceWithCloud, retryFailedPrivateWorkspaceSaves, subscribePrivateWorkspaceSyncErrors, type WorkspaceStorageMode } from "../features/persistence/privateWorkspaceStore";
import { loadVocabProgress } from "../features/vocab/vocabStore";
import type { Theme, ThemeColors } from "../types";

type NavItem = { to: string; label: string; icon: ReactNode };



const MINE_BASE_ITEMS: NavItem[] = [
  { to: "/updates", label: "检查更新", icon: ICONS.reports },
  { to: "/downloads", label: "离线下载", icon: ICONS.listening },
  { to: "/chunks", label: "我的收藏", icon: ICONS.chunks },
  { to: "/wrongbook", label: "错题", icon: ICONS.wrongbook },
  { to: "/reports", label: "报告", icon: ICONS.reports },
];

const NAV_GROUPS: Array<{ title: string; icon: ReactNode; items: NavItem[] }> = [
  {
    title: "今日",
    icon: ICONS.today,
    items: [{ to: "/today", label: "今日", icon: ICONS.today }],
  },
  {
    title: "赖世雄",
    icon: ICONS.listening,
    items: [{ to: "/american-english", label: "赖世雄", icon: ICONS.listening }],
  },
  {
    title: "词汇",
    icon: ICONS.word,
    items: [
      { to: "/words", label: "单词", icon: ICONS.word },
      { to: "/phrases", label: "短语", icon: ICONS.phrase },
      { to: "/sentences", label: "句子", icon: ICONS.sentence },
    ],
  },
  {
    title: "视听",
    icon: ICONS.reading,
    items: [
      { to: "/reading", label: "小说", icon: ICONS.reading },
      { to: "/shows", label: "影视", icon: ICONS.shows },
      { to: "/podcasts", label: "播客", icon: ICONS.podcasts },
      { to: "/englishpod", label: "EnglishPod", icon: ICONS.listening },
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
    items: MINE_BASE_ITEMS,
  },
];

const MOBILE_NAV_GROUPS: Array<{ title: string; items: NavItem[] }> = [
  {
    title: "核心入口",
    items: [
      { to: "/today", label: "今日", icon: ICONS.today },
      { to: "/american-english", label: "赖世雄", icon: ICONS.listening },
    ],
  },
  {
    title: "词汇",
    items: [
      { to: "/words", label: "单词", icon: ICONS.word },
      { to: "/phrases", label: "短语", icon: ICONS.phrase },
      { to: "/sentences", label: "句子", icon: ICONS.sentence },
    ],
  },
  {
    title: "视听",
    items: [
      { to: "/reading", label: "小说", icon: ICONS.reading },
      { to: "/shows", label: "影视", icon: ICONS.shows },
      { to: "/podcasts", label: "播客", icon: ICONS.podcasts },
      { to: "/englishpod", label: "EnglishPod", icon: ICONS.listening },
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
    items: MINE_BASE_ITEMS,
  },
];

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
  const isAdmin = user?.role === "admin";
  const navGroups = useMemo(
    () =>
      NAV_GROUPS.map((group) =>
        group.title === "我的" && isAdmin
          ? { ...group, items: [...group.items, { to: "/admin", label: "用户管理", icon: ICONS.admin }] }
          : group,
      ),
    [isAdmin],
  );
  const mobileNavGroups = useMemo(
    () =>
      MOBILE_NAV_GROUPS.map((group) =>
        group.title === "我的" && isAdmin
          ? { ...group, items: [...group.items, { to: "/admin", label: "用户管理", icon: ICONS.admin }] }
          : group,
      ),
    [isAdmin],
  );
  const mobileNavItems = useMemo(() => mobileNavGroups.flatMap((g) => g.items), [mobileNavGroups]);
  const vocabRoute = location.pathname.startsWith("/words") || location.pathname.startsWith("/phrases") || location.pathname.startsWith("/sentences");
  const activeNav =
    mobileNavItems.find((item) => location.pathname.startsWith(item.to)) ?? mobileNavItems[0];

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
      className="min-h-dvh w-full flex flex-col"
      style={{ background: "var(--bg-canvas)", color: "var(--text-primary)" }}
    >
      {/* Minimal Top Navigation Bar */}
      <header
        className="app-shell-header no-print sticky top-0 z-30 shrink-0 border-b px-3.5 md:px-6 zen-glass"
        style={{
          background: "var(--bg-surface)",
          borderColor: "var(--border-subtle)",
          paddingTop: "env(safe-area-inset-top)",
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
            {navGroups.map((group) => {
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
              className="lg:hidden inline-flex items-center justify-center gap-1 h-8 rounded-lg px-2.5 text-xs font-semibold cursor-pointer transition-colors"
              style={{
                background: mobileMenuOpen ? "var(--accent-soft)" : "var(--bg-subtle)",
                color: mobileMenuOpen ? "var(--accent-primary)" : "var(--text-primary)",
              }}
            >
              <span className="opacity-85">{activeNav.icon}</span>
              <span>{activeNav.label}</span>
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
              className="hidden xl:inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium zen-tnum"
              style={{ background: "var(--bg-subtle)", color: "var(--text-secondary)" }}
              title="已掌握词卡数"
            >
              已掌握 {stats.mastered}
            </span>

            <button
              type="button"
              onClick={onToggleTheme}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg lg:rounded-xl size-8 lg:h-9 lg:w-auto lg:px-2.5 text-xs font-medium transition-colors hover:opacity-85 cursor-pointer"
              style={{ background: "var(--bg-subtle)", color: "var(--text-secondary)" }}
              title={theme === "dark" ? "切换到白昼英伦书房" : "切换到暗夜影院模式"}
              aria-label="切换主题"
            >
              {theme === "dark" ? ICONS.sun : ICONS.moon}
              <span className="hidden lg:inline">{theme === "dark" ? "白昼" : "暗夜"}</span>
            </button>

            {user ? (
              <button
                type="button"
                onClick={() => {
                  if (window.confirm("确定要退出当前账号吗？")) {
                    onLogout?.();
                  }
                }}
                className="inline-flex items-center justify-center h-8 lg:h-9 rounded-lg lg:rounded-xl px-2.5 lg:px-3 text-xs font-medium cursor-pointer"
                style={{ background: "var(--bg-subtle)", color: "var(--text-muted)" }}
                title={`当前账号：${user.username}`}
              >
                退出
              </button>
            ) : (
              <NavLink
                to="/login"
                className="inline-flex items-center justify-center h-8 lg:h-9 rounded-lg lg:rounded-xl px-2.5 lg:px-3 text-xs font-semibold whitespace-nowrap"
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
                <div className="flex items-center gap-2">
                  {stats.wrongPending > 0 ? (
                    <span className="zen-tnum" style={{ color: "var(--accent-secondary)" }}>
                      待复习错题 {stats.wrongPending} 道
                    </span>
                  ) : (
                    <span>今日学习节奏良好</span>
                  )}
                  {isNativeApp() && (
                    <button
                      type="button"
                      onClick={() => {
                        setMobileMenuOpen(false);
                        const current = getApiOrigin();
                        const next = window.prompt("请输入后端服务器地址（如 https://your-domain.com）", current);
                        if (next !== null) {
                          setApiOrigin(next);
                          window.location.reload();
                        }
                      }}
                      className="rounded-lg px-2 py-0.5 font-semibold cursor-pointer"
                      style={{ background: "var(--accent-soft)", color: "var(--accent-primary)" }}
                    >
                      服务器
                    </button>
                  )}
                </div>
              </div>

              {mobileNavGroups.map((group) => (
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
            </nav>
          </div>,
          document.body,
        )}

      {isNativeApp() && !getApiOrigin() && (
        <div
          className="no-print shrink-0 px-4 py-2 text-center text-xs flex flex-wrap items-center justify-center gap-2"
          style={{ background: "var(--accent-secondary-soft)", color: "var(--accent-secondary)" }}
        >
          <span>安卓端尚未配置服务器地址，登录、词卡图片与音视频暂时无法连接</span>
          <button
            type="button"
            onClick={() => {
              const next = window.prompt("请输入后端服务器地址（如 https://your-domain.com）", "");
              if (next && next.trim()) {
                setApiOrigin(next);
                window.location.reload();
              }
            }}
            className="rounded-lg px-2.5 py-0.5 font-semibold underline cursor-pointer"
          >
            立即设置
          </button>
        </div>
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
      <main className="flex-1 min-w-0">
        <div
          className="w-full px-3 py-3 sm:px-4 sm:py-4 md:px-7 md:py-6"
          style={{ paddingBottom: "max(0.75rem, env(safe-area-inset-bottom))" }}
        >
          <Outlet />
        </div>
      </main>
    </div>
  );
}
