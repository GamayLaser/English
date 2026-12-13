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

  const backHref = params.get("redirect") ? `/?redirect=${encodeURIComponent(redirect)}` : "/";

  return (
    <div
      className="min-h-dvh grid place-items-center px-4 py-8 sm:p-6 zen-page-enter"
      style={{ background: c.bg, color: c.fg, paddingTop: "max(2rem, env(safe-area-inset-top))" }}
    >
      <div className="w-full max-w-[920px] grid gap-6 lg:grid-cols-[1fr_420px] lg:items-center">
        <div className="space-y-4">
          <p className="text-[13px] font-semibold tracking-[0.14em] uppercase" style={{ color: c.accent }}>CADENCE</p>
          <h2 className="text-[28px] sm:text-[34px] leading-tight font-semibold" style={{ fontFamily: "var(--font-serif)", color: c.fg }}>
            从听清一句开始，一级一级往上走。
          </h2>
          <ul className="space-y-2 text-[14px] leading-relaxed" style={{ color: c.fgSub }}>
            {["分级小说适合成人零基础慢慢爬坡", "点哪句就循环哪句，沉浸模式只留正文", "同一材料可以阅读，也可以直接听写", "翻译难度跟着你当前的水平"].map((line) => (
              <li key={line} className="flex gap-2"><span style={{ color: c.accent }}>·</span>{line}</li>
            ))}
          </ul>
        </div>
        <div className="space-y-4">
        <Link to={backHref} className="inline-flex min-h-11 items-center gap-1.5 text-[13px] font-medium" style={{ color: c.fgSub }}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="m15 18-6-6 6-6" /></svg>
          返回 Cadence 介绍
        </Link>
        <Card c={c} wash={c.accentDim} className="w-full">
          <form onSubmit={handleSubmit} className="p-6 md:p-7 space-y-5" noValidate={false}>
            <div className="flex items-center gap-3">
              <BrandLogo size={38} />
              <div>
                <p className="type-caption font-semibold tracking-[0.14em] uppercase" style={{ color: c.accent }}>
                  CADENCE
                </p>
                <h1 className="type-page leading-tight" style={{ color: c.fg, fontFamily: "var(--font-serif)" }}>
                  {mode === "login" ? "欢迎回来" : "创建学习账号"}
                </h1>
              </div>
            </div>

            <div role="tablist" aria-label="登录或注册" className="grid grid-cols-2 gap-1 rounded-xl p-1" style={{ background: c.inputBg }}>
              {(["login", "register"] as const).map((item) => (
                <button
                  key={item}
                  type="button"
                  role="tab"
                  aria-selected={mode === item}
                  onClick={() => { setError(""); setMode(item); }}
                  className="min-h-10 rounded-lg text-[13px] font-medium transition-colors cursor-pointer"
                  style={mode === item ? { background: c.card, color: c.fg, boxShadow: "var(--shadow-card)" } : { color: c.fgSub }}
                >
                  {item === "login" ? "登录" : "注册"}
                </button>
              ))}
            </div>

            <p className="type-secondary" style={{ color: c.fgSub }}>
              {mode === "login"
                ? "登录后继续你的学习进度，手机与电脑自动同步。"
                : inviteRequired
                  ? "Cadence 目前为邀请制，请填写管理员发给你的邀请码。"
                  : "注册后即可使用全部学习模块，进度跨设备同步。"}
            </p>

            {error && (
              <p role="alert" className="rounded-xl px-3.5 py-2.5 text-[13px] leading-relaxed" style={{ background: c.dangerDim, color: c.danger }}>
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
                密码（至少 8 位）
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
                placeholder="请输入密码"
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

            <Button type="submit" variant="primary" c={c} disabled={busy} className="w-full min-h-12 md:min-h-11 text-[14px]">
              {busy ? "处理中…" : mode === "login" ? "登录并进入学习" : "注册并开始学习"}
            </Button>
          </form>
        </Card>
        <p className="text-center text-[12px]" style={{ color: c.fgMuted }}>
          没有账号或忘记密码？请联系管理员开通或重置。
        </p>
        </div>
      </div>
    </div>
  );
}
