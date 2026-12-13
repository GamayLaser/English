import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import type { AuthConfig, UserProfile } from "@shared/schemas";
import { api } from "../lib/api";
import type { ThemeColors } from "../types";
import { Button, Card } from "../components/ui";
import BrandLogo from "../components/ui/BrandLogo";
import { uiFieldClassName, uiFieldStyle } from "../components/ui/styles";
import { safeRedirectPath } from "../app/authSession";

export default function LoginPage({
  c,
  onAuthenticated,
}: {
  c: ThemeColors;
  onAuthenticated: (user: UserProfile) => void | Promise<void>;
}) {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const redirect = safeRedirectPath(params.get("redirect"));
  const [mode, setMode] = useState<"login" | "register">(params.get("mode") === "register" ? "register" : "login");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [inviteCode, setInviteCode] = useState(params.get("invite") ?? "");
  const [config, setConfig] = useState<AuthConfig | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    api.auth.config().then((value) => { if (active) setConfig(value); }).catch(() => undefined);
    return () => { active = false; };
  }, []);

  const inviteRequired = config?.inviteRequired ?? false;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError("");
    if (mode === "register" && inviteRequired && !inviteCode.trim()) {
      setError("当前为邀请制注册，请填写管理员提供的邀请码");
      return;
    }
    setBusy(true);
    try {
      const res =
        mode === "login"
          ? await api.auth.login(username, password)
          : await api.auth.register(username, password, inviteCode);
      void onAuthenticated(res.user);
      navigate(redirect, { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : "操作失败");
    } finally {
      setBusy(false);
    }
  }

  const backHref = params.get("redirect") ? "/?redirect=" + encodeURIComponent(redirect) : "/";

  return (
    <div
      className="relative min-h-dvh overflow-hidden px-4 py-8 sm:p-6 zen-page-enter"
      style={{ background: c.bg, color: c.fg, paddingTop: "max(2rem, env(safe-area-inset-top))" }}
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            "radial-gradient(50% 40% at 50% 0%, var(--accent-soft-strong), transparent 70%), radial-gradient(40% 35% at 85% 20%, var(--accent-secondary-soft), transparent 65%)",
        }}
      />

      <div className="relative mx-auto flex min-h-[calc(100dvh-4rem)] w-full max-w-[440px] flex-col justify-center gap-5">
        <div className="flex items-center justify-between gap-3">
          <Link to={backHref} className="inline-flex min-h-11 items-center gap-1.5 text-[13px] font-medium" style={{ color: c.fgSub }}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="m15 18-6-6 6-6" /></svg>
            返回
          </Link>
          <div className="inline-flex items-center gap-2">
            <BrandLogo size={28} />
            <span className="text-[18px] font-semibold tracking-tight" style={{ fontFamily: "var(--font-serif)" }}>Cadence</span>
          </div>
        </div>

        <Card c={c} wash={c.accentDim} className="w-full overflow-hidden" style={{ boxShadow: "var(--shadow-book)" }}>
          <form onSubmit={handleSubmit} className="space-y-5 p-6 sm:p-8" noValidate={false}>
            <div className="space-y-1.5 text-center">
              <h1 className="text-[26px] leading-tight font-semibold sm:text-[28px]" style={{ color: c.fg, fontFamily: "var(--font-serif)" }}>
                {mode === "login" ? "欢迎回来" : "创建账号"}
              </h1>
            </div>

            <div role="tablist" aria-label="登录或注册" className="grid grid-cols-2 gap-1 rounded-xl p-1" style={{ background: c.inputBg }}>
              {(["login", "register"] as const).map((item) => (
                <button
                  key={item}
                  type="button"
                  role="tab"
                  aria-selected={mode === item}
                  onClick={() => { setError(""); setMode(item); }}
                  className="min-h-11 rounded-lg text-[14px] font-medium transition-colors cursor-pointer"
                  style={mode === item ? { background: c.card, color: c.fg, boxShadow: "var(--shadow-card)" } : { color: c.fgSub }}
                >
                  {item === "login" ? "登录" : "注册"}
                </button>
              ))}
            </div>

            {error && (
              <p className="rounded-xl px-3 py-2 text-[13px]" style={{ background: "color-mix(in srgb, var(--status-danger) 12%, transparent)", color: "var(--status-danger)" }} role="alert">
                {error}
              </p>
            )}

            <div className="space-y-1.5">
              <label htmlFor="login-username" className="block text-[13px] font-medium" style={{ color: c.fgSub }}>
                用户名
              </label>
              <input
                id="login-username"
                name="username"
                type="text"
                required
                minLength={3}
                maxLength={64}
                autoComplete="username"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="至少 3 个字符"
                className={uiFieldClassName()}
                style={uiFieldStyle(c)}
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="login-password" className="block text-[13px] font-medium" style={{ color: c.fgSub }}>
                密码
              </label>
              <input
                id="login-password"
                name="password"
                type="password"
                required
                minLength={8}
                maxLength={256}
                autoComplete={mode === "login" ? "current-password" : "new-password"}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="至少 8 位"
                className={uiFieldClassName()}
                style={uiFieldStyle(c)}
              />
            </div>

            {mode === "register" && (
              <div className="space-y-1.5">
                <label htmlFor="login-invite" className="block text-[13px] font-medium" style={{ color: c.fgSub }}>
                  邀请码{inviteRequired ? "" : "（选填）"}
                </label>
                <input
                  id="login-invite"
                  name="inviteCode"
                  type="text"
                  required={inviteRequired}
                  maxLength={64}
                  autoComplete="off"
                  autoCapitalize="characters"
                  spellCheck={false}
                  value={inviteCode}
                  onChange={(e) => setInviteCode(e.target.value)}
                  placeholder="例如 CAD-7KQ2-M9XA"
                  className={uiFieldClassName()}
                  style={{ ...uiFieldStyle(c), letterSpacing: "0.04em" }}
                />
              </div>
            )}

            <Button type="submit" variant="primary" c={c} disabled={busy} className="w-full min-h-12 text-[15px] font-semibold">
              {busy ? "处理中…" : mode === "login" ? "登录" : "注册"}
            </Button>
          </form>
        </Card>

        <p className="text-center text-[12px]" style={{ color: c.fgMuted }}>
          没有账号或忘记密码？请联系管理员开通或重置。
        </p>
      </div>
    </div>
  );
}
