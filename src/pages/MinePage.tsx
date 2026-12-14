import { Link } from "react-router";
import type { UserProfile } from "@shared/schemas";
import type { Theme } from "../types";
import { personalItems } from "../app/navigation";
import { isAndroidApp } from "../features/native/nativeApp";
import { defaultAvatarUrl } from "../features/user/defaultAvatar";
import { navigationIcons as icons } from "../components/ui/navigationIcons";

type Props = { user: UserProfile | null; theme: Theme; onToggleTheme: () => void; onLogout: () => void };

export default function MinePage({ user, theme, onToggleTheme, onLogout }: Props) {
  const dark = theme === "dark";
  return (
    <div className="zen-page-enter mx-auto max-w-xl space-y-4 py-2">
      <div className="flex items-center gap-4 px-2 py-3">
        <img
          src={defaultAvatarUrl(user?.id ?? "guest")}
          alt=""
          className="size-14 shrink-0 rounded-full bg-info-dim object-cover ring-2 ring-[var(--border-subtle)]"
          width={56}
          height={56}
          decoding="async"
        />
        <div className="min-w-0">
          <h1 className="truncate text-xl font-semibold">{user?.username ?? "本地学习"}</h1>
          <p className="mt-1 text-xs text-muted-fg">{user ? user.role === "admin" ? "管理员" : "学习账号" : "未登录"}</p>
        </div>
      </div>
      <div className="zen-card divide-y divide-[var(--border-subtle)] rounded-2xl px-4">
        {personalItems(user, isAndroidApp()).map(item => (
          <Link to={item.to} key={item.to} className="flex min-h-14 items-center gap-3 text-sm font-medium active:opacity-70">
            <span className="text-accent [&_svg]:size-5">{item.icon}</span>
            {item.label}
            <svg className="ml-auto text-muted-fg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m9 5 7 7-7 7" /></svg>
          </Link>
        ))}
      </div>
      <button type="button" role="switch" aria-checked={dark} onClick={onToggleTheme}
        className="zen-card flex min-h-14 w-full items-center gap-3 rounded-2xl px-4 text-sm font-medium">
        <span className="text-accent [&_svg]:size-5">{icons.moon}</span>外观设置<span className="text-xs text-muted-fg">{dark ? "深色" : "浅色"}</span>
        <span className={`ml-auto flex h-6 w-11 items-center rounded-full p-[3px] ${dark ? "bg-accent" : "bg-[var(--border-subtle)]"}`}>
          <span className={`size-[18px] rounded-full bg-white shadow-sm transition-transform ${dark ? "translate-x-5" : ""}`} />
        </span>
      </button>
      {user ? (
        <button type="button" className="zen-card min-h-12 w-full rounded-2xl text-sm font-medium" onClick={() => {
          if (window.confirm("确定要退出当前账号吗？")) onLogout();
        }}>退出登录</button>
      ) : <Link to="/login" className="zen-card block rounded-2xl py-4 text-center text-sm font-medium">登录</Link>}
    </div>
  );
}
