import { bootstrapBackgroundPlayback } from "../features/native/backgroundPlayback";
import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { BrowserRouter, Link, Navigate, Outlet, Route, Routes, useNavigate } from "react-router";
import type { UserProfile } from "@shared/schemas";
import { setMediaBaseUrl } from "../features/media/mediaUrl";
import { activatePrivateWorkspaceStorage, primeLocalWorkspaceStorage, type WorkspaceStorageMode } from "../features/persistence/privateWorkspaceStore";
import { setCardsBaseUrl } from "../features/vocab/vocabStore";
import { api } from "../lib/api";
import { buildTheme } from "../theme/palette";
import type { Theme } from "../types";
import AppShell from "./AppShell";
import { setAiAuthenticated } from "../features/ai/chatRequest";
import { setLearningUser } from "../features/learning/learningStore";
import { isAndroidApp } from "../features/native/nativeApp";
import "../features/navigation/cadenceBackStack";
import { installReaderSelectionMenu } from "../features/native/readerSelection";

const TodayPage = lazy(() => import("../pages/TodayPage"));
const ShowsPage = lazy(() => import("../pages/ShowsPage"));
const PodcastsPage = lazy(() => import("../pages/PodcastsPage"));
const AmericanEnglishPage = lazy(() => import("../pages/AmericanEnglishPage"));
const CardsPage = lazy(() => import("../pages/CardsPage"));
const TranslationPage = lazy(() => import("../pages/TranslationPage"));
const WrongbookPage = lazy(() => import("../pages/WrongbookPage"));
const ReportsPage = lazy(() => import("../pages/ReportsPage"));
const ReadingPractice = lazy(() => import("../pages/ReadingPractice"));
const ListeningPractice = lazy(() => import("../pages/ListeningPractice"));
const WritingPractice = lazy(() => import("../pages/WritingPractice"));
const ChunksPage = lazy(() => import("../pages/ChunksPage"));
const AdminUsersPage = lazy(() => import("../pages/AdminUsersPage"));
const LoginPage = lazy(() => import("../pages/LoginPage"));
const DownloadsPage = lazy(() => import("../pages/DownloadsPage"));
const UpdatesPage = lazy(() => import("../pages/UpdatesPage"));
const ReviewPage = lazy(() => import("../pages/ReviewPage"));

function PageLoader() {
  return <div className="py-16 text-center text-sm opacity-60">正在加载页面…</div>;
}

function NotFoundPage() {
  return (
    <div className="py-20 text-center">
      <h1 className="text-lg font-semibold">没有这个页面</h1>
      <p className="mt-2 text-sm opacity-70">地址可能写错了。</p>
      <Link to="/today" className="mt-4 inline-block text-sm font-medium underline">回到今日</Link>
    </div>
  );
}

function StorageGate({ ready }: { ready: boolean }) {
  if (!ready) {
    return <div className="py-16 text-center text-sm opacity-60">正在打开学习记录…</div>;
  }
  return <Outlet />;
}

export default function App() {
  const [storageMode, setStorageMode] = useState<WorkspaceStorageMode | "loading">(() => {
    primeLocalWorkspaceStorage();
    return "loading";
  });
  const [user, setUser] = useState<UserProfile | null>(null);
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
    let active = true;
    (async () => {
      let namespace = "dev-user";
      const [me, health] = await Promise.all([
        Promise.race([
          api.auth.me(),
          new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timeout")), 4000)),
        ]).catch(() => null),
        Promise.race([
          api.health(),
          new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timeout")), 3000)),
        ]).catch(() => null),
      ]);
      if (!active) return;
      if (me?.user) {
        setUser(me.user);
        setAiAuthenticated(true);
        namespace = me.user.id;
      } else {
        setAiAuthenticated(false);
      }
      setMediaBaseUrl(health?.mediaCdnUrl || "");
      setCardsBaseUrl(health?.cardsCdnUrl || "");
      const mode = await activatePrivateWorkspaceStorage(namespace, { remoteSync: Boolean(me?.user) });
      if (active) { setLearningUser(me?.user?.id ?? null); setStorageMode(mode); }
    })();
    return () => {
      active = false;
    };
  }, []);

  async function handleAuthenticated(nextUser: UserProfile) {
    setLearningUser(undefined);
    setAiAuthenticated(true);
    setUser(nextUser);
    setStorageMode("loading");
    const mode = await activatePrivateWorkspaceStorage(nextUser.id);
    setLearningUser(nextUser.id);
    setStorageMode(mode);
  }

  async function handleLogout() {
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

  return (
    <BrowserRouter>
      <AppRouter
        theme={theme}
        colors={colors}
        user={user}
        storageMode={storageMode}
        onAuthenticated={handleAuthenticated}
        onLogout={handleLogout}
        onToggleTheme={() => setTheme((t) => (t === "dark" ? "light" : "dark"))}
      />
    </BrowserRouter>
  );
}

function AppRouter({
  theme,
  colors,
  user,
  storageMode,
  onAuthenticated,
  onLogout,
  onToggleTheme,
}: {
  theme: Theme;
  colors: ReturnType<typeof buildTheme>;
  user: UserProfile | null;
  storageMode: WorkspaceStorageMode | "loading";
  onAuthenticated: (u: UserProfile) => Promise<void>;
  onLogout: () => Promise<void>;
  onToggleTheme: () => void;
}) {
  const navigate = useNavigate();
  const [nativePlaybackError, setNativePlaybackError] = useState("");
  useEffect(() => {
    if (!isAndroidApp()) return;
    const error = (event: Event) => setNativePlaybackError(String((event as CustomEvent).detail));
    window.addEventListener("background-playback-error", error);
    return () => window.removeEventListener("background-playback-error", error);
  }, []);
  useEffect(() => installReaderSelectionMenu(), []);
  useEffect(() => {
    if (storageMode === "loading") return;
    return bootstrapBackgroundPlayback(route => navigate(route));
  }, [navigate, storageMode]);

  async function handleLogoutAndRedirect() {
    await onLogout();
    navigate("/login", { replace: true });
  }

  return (
    <Suspense fallback={<PageLoader />}>
      {nativePlaybackError && <div role="alert" className="fixed bottom-6 left-4 right-4 z-[100] mx-auto max-w-lg rounded-xl border p-4 shadow-lg" style={{ background: colors.card, color: colors.danger }}>
        <span>{nativePlaybackError}</span><button className="ml-4 underline" onClick={() => setNativePlaybackError("")}>关闭</button>
      </div>}
      <Routes>
        <Route
          path="/login"
          element={<LoginPage c={colors} onAuthenticated={(u) => void onAuthenticated(u)} />}
        />
        <Route
          element={
            <AppShell
              theme={theme}
              colors={colors}
              user={user}
              storageMode={storageMode}
              onLogout={() => void handleLogoutAndRedirect()}
              onToggleTheme={onToggleTheme}
            />
          }
        >
          <Route element={<StorageGate ready={storageMode !== "loading"} />}>
          <Route index element={<Navigate to="/today" replace />} />
          <Route path="/today" element={<TodayPage c={colors} />} />
          <Route path="/shows" element={<ShowsPage c={colors} />} />
          <Route path="/podcasts" element={<PodcastsPage c={colors} />} />
          <Route path="/american-english" element={<AmericanEnglishPage c={colors} />} />
          <Route path="/englishpod" element={<AmericanEnglishPage key="englishpod" c={colors} englishPod />} />
          <Route path="/words" element={<CardsPage mode="word" c={colors} />} />
          <Route path="/phrases" element={<CardsPage mode="phrase" c={colors} />} />
          <Route path="/sentences" element={<CardsPage mode="sentence" c={colors} />} />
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
      </Routes>
    </Suspense>
  );
}
