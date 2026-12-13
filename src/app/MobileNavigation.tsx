import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { Link, NavLink, useLocation, useNavigate, useNavigationType } from "react-router";
import BrandLogo from "../components/ui/BrandLogo";
import { CloseIcon } from "../components/ui/navigationIcons";
import { isMobileViewport } from "../features/navigation/mobileDetail";
import { useCadenceDismiss } from "../features/navigation/cadenceBackStack";
import { MobileMiniPlayer } from "../features/media/mobileMiniPlayer";
import type { NavGroup } from "./navigation";

export function MobileHeader({ groups }: { groups: NavGroup[] }) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const navigationType = useNavigationType();
  useLayoutEffect(() => {
    if (navigationType !== "POP" && isMobileViewport()) window.scrollTo(0, 0);
  }, [pathname, navigationType]);
  const group = groups.find(g => g.items.some(item => item.to === pathname));
  const title = pathname === "/mine" ? "我的" : group?.items.find(item => item.to === pathname)?.label;
  function goBack() {
    const state = window.history.state;
    if (state?.cadenceBack != null || state?.idx > 0) navigate(-1);
    else navigate(group?.title === "我的" ? "/mine" : "/today", { replace: true });
  }
  return (
    <div className="flex h-[52px] items-center justify-center lg:hidden">
      {pathname === "/today" ? (
        <div className="flex items-center gap-2 text-lg font-semibold tracking-tight" style={{ fontFamily: "var(--font-serif)" }}>
          <BrandLogo size={25} /> Cadence
        </div>
      ) : (
        <>
          <button type="button" onClick={goBack} aria-label="返回" className="absolute left-2 grid size-11 place-items-center rounded-full active:bg-info-dim">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m15 5-7 7 7 7" /></svg>
          </button>
          <span className="text-base font-semibold">{title ?? "Cadence"}</span>
        </>
      )}
    </div>
  );
}

function SectionSheet({ group, close }: { group: NavGroup; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useCadenceDismiss(true, close);
  useLayoutEffect(() => {
    const el = dialog.current!;
    const desktop = window.matchMedia("(min-width: 64rem)");
    const previous = document.documentElement.style.overflow;
    document.documentElement.style.overflow = "hidden";
    el.showModal();
    desktop.addEventListener("change", close);
    return () => {
      desktop.removeEventListener("change", close);
      document.documentElement.style.overflow = previous;
      el.close();
    };
  }, [close]);

  return (
    <dialog ref={dialog} aria-label={group.title} onCancel={close}
      onClick={event => { if (event.target === event.currentTarget) close(); }}
      className="fixed inset-x-0 top-auto bottom-0 m-auto mb-0 max-h-[85dvh] w-full max-w-xl overflow-y-auto overscroll-contain rounded-t-3xl border-0 bg-card p-0 text-inherit shadow-xl backdrop:bg-black/40">
      <div className="px-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-2">
        <div className="flex items-center justify-between pb-2">
          <h2 className="pl-1 text-base font-semibold">{group.title}</h2>
          <button type="button" aria-label="关闭菜单" onClick={close} className="grid size-11 place-items-center rounded-full text-muted-fg active:bg-info-dim"><CloseIcon size={18}/></button>
        </div>
        <div className="grid grid-cols-2 gap-2">
          {group.items.map(item => (
            <NavLink key={item.to} to={item.to} onClick={close}
              className={({ isActive }) => `flex min-h-14 items-center gap-2 rounded-2xl px-2.5 text-sm font-medium active:opacity-75 ${isActive ? "zen-nav-active" : "bg-[var(--bg-subtle)]"}`}>
              <span className="grid size-8 shrink-0 place-items-center rounded-xl bg-card text-accent [&_svg]:size-[18px]">{item.icon}</span>
              {item.label}
            </NavLink>
          ))}
        </div>
      </div>
    </dialog>
  );
}

function BottomTabs({ groups }: { groups: NavGroup[] }) {
  const { pathname } = useLocation();
  const [open, setOpen] = useState("");
  const sheet = groups.find(group => group.title === open);
  const close = useCallback(() => setOpen(""), []);
  return (
    <>
      <nav aria-label="底部导航" className="mx-auto flex h-16 max-w-xl items-stretch px-1">
        {groups.map(group => {
          const { title, items } = group;
          const to = title === "今日" ? "/today" : title === "我的" ? "/mine" : null;
          const active = to === pathname || items.some(item => item.to === pathname);
          const className = `flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 text-xs active:opacity-70 ${active ? "font-semibold text-accent" : "font-medium text-muted-fg"}`;
          const label = <>
            <span className={`grid h-8 w-12 place-items-center rounded-full [&_svg]:size-[21px] ${active ? "bg-info-dim" : ""}`}>{group.icon}</span>
            {title}
          </>;
          return to
            ? <Link key={title} to={to} aria-current={active ? "page" : undefined} className={className}>{label}</Link>
            : <button type="button" key={title} className={className} aria-haspopup="dialog" aria-expanded={open === title}
                aria-current={active ? "true" : undefined} onClick={() => setOpen(title)}>{label}</button>;
        })}
      </nav>
      {sheet && <SectionSheet group={sheet} close={close} />}
    </>
  );
}

export function MobileNavigation({ groups, hidden }: { groups: NavGroup[]; hidden: boolean }) {
  const { pathname } = useLocation();
  return (
    <div className={`mobile-navigation no-print sticky bottom-0 z-40 shrink-0 border-t border-border-sub bg-card pb-[env(safe-area-inset-bottom)] lg:hidden ${hidden ? "hidden" : ""}`}>
      <MobileMiniPlayer />
      {!hidden && <BottomTabs key={pathname} groups={groups} />}
    </div>
  );
}
