import { bootstrapBackgroundPlayback } from "../features/native/backgroundPlayback";
import { Suspense, useEffect, useMemo, useState, type ReactNode } from "react";
import { lazyRoute } from "./lazyRoute";
import { BrowserRouter, Link, Navigate, Outlet, Route, Routes, useLocation, useNavigate, useSearchParams } from "react-router";
import type { UserProfile } from "@shared/schemas";
import { canAccessPath } from "@shared/menus";
import { setMediaBaseUrl } from "../features/media/mediaUrl";
import { startMediaTicketRefresh, stopMediaTicketRefresh } from "../features/media/mediaTicket";
import { activatePrivateWorkspaceStorage, primeLocalWorkspaceStorage, type WorkspaceStorageMode } from "../features/persistence/privateWorkspaceStore";
import { setCardsBaseUrl } from "../features/vocab/vocabStore";
import { api } from "../lib/api";
import { buildTheme } from "../theme/palette";
import type { Theme } from "../types";
import AppShell from "./AppShell";
import ErrorBoundary from "../components/ErrorBoundary";
import BrandLogo from "../components/ui/BrandLogo";
import { setAiAuthenticated } from "../features/ai/chatRequest";
import { setLearningUser } from "../features/learning/learningStore";
import { isAndroidApp, isNativeApp, isPackagedClient } from "../features/native/nativeApp";
import "../features/navigation/cadenceBackStack";
import { installReaderSelectionMenu } from "../features/native/readerSelection";
import { clearCachedUser, loadCachedUser, safeRedirectPath, saveCachedUser } from "./authSession";

const PreferencesPage = lazyRoute(() => import("../pages/PreferencesPage"));
const TodayPage = lazyRoute(() => import("../pages/TodayPage"));
const ShowsPage = lazyRoute(() => import("../pages/ShowsPage"));
const VoaPage = lazyRoute(() => import("../pages/VoaPage"));
const PodcastsPage = lazyRoute(() => import("../pages/PodcastsPage"));
const ArticlesPage = lazyRoute(() => import("../pages/ArticlesPage"));
const AmericanEnglishPage = lazyRoute(() => import("../pages/AmericanEnglishPage"));
const CardsPage = lazyRoute(() => import("../pages/CardsPage"));
const TranslationPage = lazyRoute(() => import("../pages/TranslationPage"));
const WrongbookPage = lazyRoute(() => import("../pages/WrongbookPage"));
const ReportsPage = lazyRoute(() => import("../pages/ReportsPage"));
const ReadingPractice = lazyRoute(() => import("../pages/ReadingPractice"));
const ListeningPractice = lazyRoute(() => import("../pages/ListeningPractice"));
const WritingPractice = lazyRoute(() => import("../pages/WritingPractice"));
const ChunksPage = lazyRoute(() => import("../pages/ChunksPage"));
const AdminUsersPage = lazyRoute(() => import("../pages/AdminUsersPage"));
const LoginPage = lazyRoute(() => import("../pages/LoginPage"));
const LandingPage = lazyRoute(() => import("../pages/LandingPage"));
const DownloadsPage = lazyRoute(() => import("../pages/DownloadsPage"));
const UpdatesPage = lazyRoute(() => import("../pages/UpdatesPage"));
const ReviewPage = lazyRoute(() => import("../pages/ReviewPage"));
const MinePage = lazyRoute(() => import("../pages/MinePage"));

function PageLoader() {
  return <div className="py-16 text-center text-sm" style={{ color: "var(--text-muted)" }}>正在加载页面…</div>;
}

function Splash() {
  return (
    <div className="min-h-dvh grid place-items-center" style={{ background: "var(--bg-canvas)" }}>
      <div className="flex flex-col items-center gap-3" aria-live="polite">
        <BrandLogo size={40} />
        <p className="text-sm" style={{ color: "var(--text-muted)" }}>正在打开 Cadence…</p>
      </div>
    </div>
  );
}

function NotFoundPage() {
  return (
    <div className="py-20 text-center">
      <h1 className="text-lg font-semibold">没有这个页面</h1>
      <p className="mt-2 text-sm" style={{ color: "var(--text-secondary)" }}>地址可能写错了。</p>
      <Link to="/today" className="mt-4 inline-block text-sm font-medium underline">回到今日</Link>
    </div>
  );
}

function NoAccessPage() {
  return (
    <div className="py-20 text-center max-w-md mx-auto">
      <h1 className="text-lg font-semibold">这个模块暂未对你的账号开放</h1>
      <p className="mt-2 text-sm leading-relaxed" style={{ color: "var(--text-secondary)" }}>如需使用，请联系管理员在「用户管理」中开通对应模块。</p>
      <Link to="/today" className="mt-4 inline-block text-sm font-medium underline">回到今日</Link>
    </div>
  );
}

function StorageGate({ ready }: { ready: boolean }) {
  const [forceReady, setForceReady] = useState(false);
  useEffect(() => {
    if (ready) {
      setForceReady(false);
      return;
    }
    const timer = window.setTimeout(() => setForceReady(true), 12_000);
    return () => window.clearTimeout(timer);
  }, [ready]);
  if (!ready && !forceReady) {
    return <div className="py-16 text-center text-sm" style={{ color: "var(--text-muted)" }}>正在打开学习记录…</div>;
  }
  return <Outlet />;
}

/** Sends visitors without a session to the landing page, remembering where they wanted to go. */
function RequireAuth({ allowed, children }: { allowed: boolean; children: ReactNode }) {
  const location = useLocation();
  if (!allowed) {
    const target = `${location.pathname}${location.search}`;
    return <Navigate to={`/?redirect=${encodeURIComponent(target)}`} replace />;
  }
  return <>{children}</>;
}

/** Applies the per-account module permissions (allowedMenus). */
function ModuleGate({ user, enforce }: { user: UserProfile | null; enforce: boolean }) {
  const location = useLocation();
  if (enforce && user && !canAccessPath(user, location.pathname) && location.pathname !== "/admin") return <NoAccessPage />;
  return <Outlet />;
}

function RouteErrorBoundary({ children }: { children: ReactNode }) {
  const location = useLocation();
  return <ErrorBoundary resetKey={location.pathname}>{children}</ErrorBoundary>;
}

function BootRouter({ children }: { children: ReactNode }) {
  return <BrowserRouter>{children}</BrowserRouter>;
}

export default function App() {
  const [storageMode, setStorageMode] = useState<WorkspaceStorageMode | "loading">(() => {
    primeLocalWorkspaceStorage();
    return "loading";
  });
  const [user, setUser] = useState<UserProfile | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [authRequired, setAuthRequired] = useState(true);
  const [mediaAuthRequired, setMediaAuthRequired] = useState(false);
  const [theme, setTheme] = useState<Theme>(() => {
    try {
      const saved = localStorage.getItem("workspace:theme-v1");
      if (saved === "light" || saved === "dark") return saved;
    } catch {}
    return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  });

  const colors = useMemo(() => buildTheme(theme), [theme]);

  useEffect(() => {
    const root = document.documentElement;
    root.classList.remove("light", "dark");
    root.classList.add(theme);
    root.setAttribute("data-theme", theme);
    try {
      localStorage.setItem("workspace:theme-v1", theme);
    } catch {}
  }, [theme]);

  useEffect(() => {
    if (user && mediaAuthRequired) startMediaTicketRefresh(true);
    else stopMediaTicketRefresh();
  }, [user?.id, mediaAuthRequired]);

  useEffect(() => {
    let active = true;
    (async () => {
      const timeout = (ms: number) => new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timeout")), ms));
      const [meResult, health] = await Promise.all([
        Promise.race([api.auth.me(), timeout(5000)]).then(
          (value) => ({ ok: true as const, user: value.user }),
          () => ({ ok: false as const, user: null }),
        ),
        Promise.race([api.health(), timeout(4000)]).catch(() => null),
      ]);
      if (!active) return;
      let resolvedUser: UserProfile | null = null;
      let remoteSync = false;
      if (meResult.ok && meResult.user) {
        resolvedUser = meResult.user;
        remoteSync = true;
        saveCachedUser(meResult.user);
      } else if (meResult.ok) {
        clearCachedUser();
      } else {
        // Offline / server unreachable: keep a previously signed-in learner
        // working from local data (downloads, progress) until the network returns.
        resolvedUser = loadCachedUser();
      }
      // Fail closed when the server cannot be reached: the gate stays on.
      // Packaged Android / native clients must always require login before content.
      const required = isPackagedClient() ? true : health ? health.authRequired !== false : true;
      setAuthRequired(required);
      setMediaAuthRequired(Boolean(health?.mediaAuthRequired));
      setUser(resolvedUser);
      setAiAuthenticated(Boolean(resolvedUser && remoteSync));
      setMediaBaseUrl(health?.mediaCdnUrl || "");
      setCardsBaseUrl(health?.cardsCdnUrl || "");
      setAuthChecked(true);
      const namespace = resolvedUser?.id ?? "dev-user";
      let mode: WorkspaceStorageMode = "local";
      try {
        mode = await activatePrivateWorkspaceStorage(namespace, { remoteSync });
      } catch {
        mode = "local";
      }
      if (active) {
        setLearningUser(remoteSync ? resolvedUser?.id ?? null : null);
        setStorageMode(mode);
        try {
          sessionStorage.removeItem("cadence:lazy-route-reload");
        } catch {
          /* ignore */
        }
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  async function handleAuthenticated(nextUser: UserProfile) {
    saveCachedUser(nextUser);
    setLearningUser(undefined);
    setAiAuthenticated(true);
    setUser(nextUser);
    setStorageMode("loading");
    const mode = await activatePrivateWorkspaceStorage(nextUser.id);
    setLearningUser(nextUser.id);
    setStorageMode(mode);
  }

  async function handleLogout() {
    clearCachedUser();
    setLearningUser(undefined);
    setAiAuthenticated(false);
    try {
      await api.auth.logout();
    } catch {}
    setUser(null);
    setStorageMode("loading");
    const mode = await activatePrivateWorkspaceStorage("dev-user", { remoteSync: false });
    setLearningUser(null);
    setStorageMode(mode);
  }

  if (!authChecked) return <Splash />;

  return (
    <BootRouter>
      <RouteErrorBoundary>
        <AppRouter
          theme={theme}
          colors={colors}
          user={user}
          authRequired={authRequired}
          storageMode={storageMode}
          onAuthenticated={handleAuthenticated}
          onLogout={handleLogout}
          onToggleTheme={() => setTheme((t) => (t === "dark" ? "light" : "dark"))}
        />
      </RouteErrorBoundary>
    </BootRouter>
  );
}

function HomeRoute({ user, authRequired, children }: { user: UserProfile | null; authRequired: boolean; children: ReactNode }) {
  const [params] = useSearchParams();
  const location = useLocation();
  if (user || !authRequired) return <Navigate to={safeRedirectPath(params.get("redirect"))} replace />;
  // Android / Windows packaged clients: open Login first, not the marketing landing or content.
  if (isPackagedClient() && location.pathname === "/") {
    const redirect = params.get("redirect");
    const to = redirect ? `/login?redirect=${encodeURIComponent(safeRedirectPath(redirect))}` : "/login";
    return <Navigate to={to} replace />;
  }
  return <>{children}</>;
}

function AppRouter({
  theme,
  colors,
  user,
  authRequired,
  storageMode,
  onAuthenticated,
  onLogout,
  onToggleTheme,
}: {
  theme: Theme;
  colors: ReturnType<typeof buildTheme>;
  user: UserProfile | null;
  authRequired: boolean;
  storageMode: WorkspaceStorageMode | "loading";
  onAuthenticated: (u: UserProfile) => Promise<void>;
  onLogout: () => Promise<void>;
  onToggleTheme: () => void;
}) {
  const navigate = useNavigate();
  const [nativePlaybackError, setNativePlaybackError] = useState("");
  const signedIn = Boolean(user) || !authRequired;
  useEffect(() => {
    if (!isAndroidApp()) return;
    const error = (event: Event) => setNativePlaybackError(String((event as CustomEvent).detail));
    window.addEventListener("background-playback-error", error);
    return () => window.removeEventListener("background-playback-error", error);
  }, []);
  useEffect(() => installReaderSelectionMenu(), []);
  useEffect(() => {
    if (storageMode === "loading" || !signedIn) return;
    return bootstrapBackgroundPlayback(route => navigate(route));
  }, [navigate, storageMode, signedIn]);

  async function handleLogoutAndRedirect() {
    await onLogout();
    navigate("/", { replace: true });
  }

  return (
    <Suspense fallback={<PageLoader />}>
      {nativePlaybackError && <div role="alert" className="fixed bottom-6 left-4 right-4 z-[100] mx-auto max-w-lg rounded-xl border p-4 shadow-lg" style={{ background: colors.card, color: colors.danger }}>
        <span>{nativePlaybackError}</span><button className="ml-4 underline min-h-11" onClick={() => setNativePlaybackError("")}>关闭</button>
      </div>}
      <Routes>
        <Route
          index
          element={
            <HomeRoute user={user} authRequired={authRequired}>
              <LandingPage theme={theme} onToggleTheme={onToggleTheme} />
            </HomeRoute>
          }
        />
        <Route
          path="/login"
          element={
            <HomeRoute user={user} authRequired={authRequired}>
              <LoginPage c={colors} onAuthenticated={onAuthenticated} />
            </HomeRoute>
          }
        />
        <Route
          element={
            <RequireAuth allowed={signedIn}>
              <AppShell
                theme={theme}
                colors={colors}
                user={user}
                storageMode={storageMode}
                onLogout={() => void handleLogoutAndRedirect()}
                onToggleTheme={onToggleTheme}
              />
            </RequireAuth>
          }
        >
          <Route element={<StorageGate ready={storageMode !== "loading"} />}>
          <Route element={<ModuleGate user={user} enforce={authRequired} />}>
          <Route path="/preferences" element={<PreferencesPage c={colors} />} />
          <Route path="/mine" element={<MinePage user={user} theme={theme} onToggleTheme={onToggleTheme} onLogout={handleLogoutAndRedirect} />} />
          <Route path="/today" element={<TodayPage c={colors} user={user} />} />
          <Route path="/shows" element={<ShowsPage c={colors} />} />
          <Route path="/voa" element={<VoaPage c={colors} />} />
          <Route path="/podcasts" element={<PodcastsPage c={colors} />} />
          <Route path="/articles" element={<ArticlesPage c={colors} />} />
          <Route path="/american-english" element={<AmericanEnglishPage c={colors} />} />
          <Route path="/englishpod" element={<AmericanEnglishPage key="englishpod" c={colors} englishPod />} />
          <Route path="/words" element={<CardsPage key="word" mode="word" c={colors} />} />
          <Route path="/phrases" element={<CardsPage key="phrase" mode="phrase" c={colors} />} />
          <Route path="/sentences" element={<CardsPage key="sentence" mode="sentence" c={colors} />} />
          <Route path="/practice" element={<TranslationPage c={colors} />} />
          <Route path="/reading" element={<ReadingPractice c={colors} />} />
          <Route path="/listening" element={<ListeningPractice c={colors} />} />
          <Route path="/writing" element={<WritingPractice c={colors} />} />
          <Route path="/review" element={<ReviewPage c={colors} />} />
          <Route path="/wrongbook" element={<WrongbookPage c={colors} />} />
          <Route path="/reports" element={<ReportsPage c={colors} />} />
          <Route path="/downloads" element={isAndroidApp() ? <DownloadsPage c={colors} /> : <Navigate to="/today" replace />} />
          <Route path="/updates" element={isAndroidApp() ? <UpdatesPage c={colors} /> : <Navigate to="/today" replace />} />
          <Route path="/chunks" element={<ChunksPage c={colors} />} />
          <Route path="/admin" element={<AdminUsersPage c={colors} user={user} onSessionEnded={handleLogoutAndRedirect} />} />
          <Route path="*" element={<NotFoundPage />} />
          </Route>
          </Route>
        </Route>
      </Routes>
    </Suspense>
  );
}
