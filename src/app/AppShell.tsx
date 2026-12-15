import { navigationIcons as ICONS } from "../components/ui/navigationIcons";
import { appUpdateClient } from "../features/native/appUpdate";
import { useSyncExternalStore, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useCadenceDismiss } from "../features/navigation/cadenceBackStack";
import { createPortal } from "react-dom";
import { NavLink, Outlet, useLocation, useNavigation } from "react-router";
import ErrorBoundary from "../components/ErrorBoundary";
import type { UserProfile } from "@shared/schemas";
import { navigationFor, type NavItem } from "./navigation";
import { MobileNavigation } from "./MobileNavigation";
import { MobileDetailContext } from "../features/navigation/mobileDetail";
import BrandLogo from "../components/ui/BrandLogo";
import { loadWrongBook } from "../features/english/storage";
import { BackToTop } from "../components/ui/BackToTop";
import { installSleepTimer } from "../features/media/sleepTimer";
import { installGlobalSpacebarPlayback } from "../features/media/spacebarPlayback";
import { isAndroidApp } from "../features/native/nativeApp";
import { replaceFailedPrivateWorkspaceWithCloud, retryFailedPrivateWorkspaceSaves, subscribePrivateWorkspaceSyncErrors, type WorkspaceStorageMode } from "../features/persistence/privateWorkspaceStore";
import { loadVocabProgress } from "../features/vocab/vocabStore";
import type { Theme, ThemeColors } from "../types";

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
          <span className="rounded-full px-1.5 py-0.5 text-[11px] font-semibold zen-tnum leading-none" style={{ background: "var(--accent-secondary-soft)", color: "var(--accent-secondary)" }}>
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
              className={({ isActive }) =>
                `flex items-center gap-2 rounded-lg px-3 py-2 text-sm touch-manipulation ${isActive ? "zen-nav-active" : "text-[var(--text-secondary)]"}`
              }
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

function PageErrorBoundary({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  return <ErrorBoundary resetKey={pathname}>{children}</ErrorBoundary>;
}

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
  const [mobileDetail, setMobileDetail] = useState(false);
  const [openGroup, setOpenGroup] = useState<string | null>(null);
  const [syncNotice, setSyncNotice] = useState("");
  const location = useLocation();
  const navigation = useNavigation();
  const routeLoading = navigation.state === "loading";
  const androidApp = isAndroidApp();
  const update = useSyncExternalStore(appUpdateClient.subscribe, appUpdateClient.getSnapshot);
  useEffect(() => {
    if (androidApp && appUpdateClient.getSnapshot().status === "idle") void appUpdateClient.check();
  }, [androidApp]);
  const { desktop: navGroups, mobile } = useMemo(() => navigationFor(user, androidApp), [user, androidApp]);
  const hideMobileNav = mobileDetail || ["/reading", "/american-english", "/englishpod"].includes(location.pathname);
  const vocabRoute = location.pathname.startsWith("/words") || location.pathname.startsWith("/phrases") || location.pathname.startsWith("/sentences");

  useEffect(() => {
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

  useCadenceDismiss(Boolean(openGroup), () => setOpenGroup(null));
  useEffect(() => {
    const refresh = () => setStats(readLearningStats());
    refresh();
    window.addEventListener("workspace:stats-updated", refresh);
    return () => window.removeEventListener("workspace:stats-updated", refresh);
  }, [user?.id]);

  useEffect(() => installGlobalSpacebarPlayback(), []);
  useEffect(installSleepTimer, [user?.id]);
  useEffect(() => {
    if (!androidApp || !navigator.vibrate) return;
    const feedback = (e: MouseEvent) => {
      if (e.target instanceof Element && e.target.closest(".mobile-navigation button,.zen-tool-chip,.vocab-action-btn,button[role=switch]")) navigator.vibrate(8);
    };
    document.addEventListener("click", feedback);
    return () => document.removeEventListener("click",feedback);
  }, [androidApp]);
  useEffect(() => {
    const normalize = (value: string) => value.trim().replace(/\s+/g, " ").toLowerCase();
    const targets = [location.state?.sourceText, location.state?.sourceExcerpt]
      .filter((value): value is string => typeof value === "string" && !!value.trim()).map(normalize);
    if (!targets.length || !["/reading","/podcasts","/articles","/shows","/american-english","/englishpod"].includes(location.pathname)) return;
    const find = () => {
      const lines = Array.from(document.querySelectorAll<HTMLElement>("[data-reading-line], [data-audio-cue], [data-transcript-line]"));
      let line: HTMLElement | undefined;
      for (const target of targets) {
        line = lines.find(node => normalize(node.dataset.readingText ?? node.textContent ?? "").includes(target));
        if (line) break;
      }
      if (!line) return;
      window.clearInterval(timer);
      line.scrollIntoView({block:"center"});
      line.animate([{backgroundColor:"var(--accent-soft-strong)"},{backgroundColor:"transparent"}], {duration:2400});
    };
    const timer = window.setInterval(find,250);
    const limit = window.setTimeout(() => window.clearInterval(timer),8000);
    return () => { window.clearInterval(timer); window.clearTimeout(limit); };
  }, [location.key]);
  useEffect(() => {
    const focus = (e: FocusEvent) => {
      const field = e.target;
      if (!(field instanceof HTMLElement) || field.id === "translation-answer" || !field.matches("input,textarea,[contenteditable=true]")) return;
      window.setTimeout(() => {
        if (document.activeElement !== field) return;
        const viewport = window.visualViewport;
        const bottom = (viewport?.height ?? innerHeight) + (viewport?.offsetTop ?? 0);
        if (field.getBoundingClientRect().bottom > bottom - 80) field.scrollIntoView({block:"center"});
      }, 320);
    };
    document.addEventListener("focusin", focus);
    return () => document.removeEventListener("focusin", focus);
  }, []);

  useEffect(() => subscribePrivateWorkspaceSyncErrors((message) => setSyncNotice(message)), []);

  return (
    <div
      className="min-h-dvh w-full flex flex-col"
      style={{ background: "var(--bg-canvas)", color: "var(--text-primary)" }}
    >
      {/* Minimal Top Navigation Bar */}
      <header
        className="app-shell-header hidden lg:block no-print sticky top-0 z-30 shrink-0 border-b px-3.5 md:px-6 zen-glass"
        style={{
          background: "var(--bg-surface)",
          borderColor: "var(--border-subtle)",
          paddingTop: "env(safe-area-inset-top)",
        }}
      >
        <div className="mx-auto max-w-[1440px] hidden lg:flex items-center justify-between gap-2.5 h-14">
          {/* Brand */}
          <NavLink to="/today" className="flex min-h-10 items-center gap-2 shrink-0">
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
              const groupActive = group.title === "词句"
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
                  badge={0}
                  onToggle={() => setOpenGroup((current) => (current === group.title ? null : group.title))}
                  onClose={() => setOpenGroup(null)}
                />
              );
            })}
          </nav>

          <div className="flex items-center gap-2 shrink-0">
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
              className="inline-flex items-center justify-center gap-1.5 rounded-lg lg:rounded-xl size-8 lg:h-8 lg:w-auto lg:px-2.5 text-xs font-medium transition-colors hover:opacity-85 cursor-pointer"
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
                className="inline-flex items-center justify-center h-8 rounded-lg lg:rounded-xl px-2.5 text-xs font-medium cursor-pointer"
                style={{ background: "var(--bg-subtle)", color: "var(--text-muted)" }}
                title={`当前账号：${user.username}`}
              >
                退出
              </button>
            ) : (
              <NavLink
                to="/login"
                className="inline-flex items-center justify-center h-8 rounded-lg lg:rounded-xl px-2.5 text-xs font-semibold whitespace-nowrap"
                style={{ background: "var(--accent-soft)", color: "var(--accent-primary)" }}
              >
                登录
              </NavLink>
            )}
          </div>
        </div>
      </header>

      {routeLoading && (
        <div
          className="no-print pointer-events-none fixed inset-x-0 top-0 z-[90] h-0.5 origin-left animate-pulse"
          style={{ background: "var(--accent-primary)", top: "max(0px, env(safe-area-inset-top))" }}
          role="progressbar"
          aria-label="页面加载中"
        />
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
      {androidApp && location.pathname !== "/updates" && ["available", "ready"].includes(update.status) && (
        <NavLink to="/updates" className="block px-4 py-2 text-center text-sm font-medium" style={{ background: "var(--accent-soft)", color: "var(--accent-primary)" }}>
          Cadence {update.release?.versionName} {update.status === "ready" ? "已下载，点击安装" : "可更新，点击查看"}
        </NavLink>
      )}
      <main tabIndex={-1} className="outline-none flex-1 min-w-0 max-lg:pt-[env(safe-area-inset-top)]">
        <div
          className="w-full px-3 py-3 sm:px-4 sm:py-4 md:px-7 md:py-6"
          style={hideMobileNav ? undefined : { paddingBottom: "0.75rem" }}
        >
          <MobileDetailContext.Provider value={setMobileDetail}>
            <PageErrorBoundary>
              <Outlet />
            </PageErrorBoundary>
          </MobileDetailContext.Provider>
        </div>
      </main>
      {!hideMobileNav && <BackToTop key={location.pathname} />}
      <MobileNavigation groups={mobile} hidden={hideMobileNav} />
    </div>
  );
}
