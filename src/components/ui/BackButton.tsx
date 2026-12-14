import { useLocation, useNavigate } from "react-router";

export function BackButton({ reader = false }: { reader?: boolean }) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const personal = ["/chunks", "/reports", "/wrongbook", "/downloads", "/updates", "/admin"].includes(pathname);
  if (!reader && !personal && pathname !== "/review" && pathname !== "/preferences") return null;
  return <button type="button" aria-label="返回" className={`grid size-11 shrink-0 place-items-center rounded-full active:bg-info-dim ${reader ? "absolute left-0 top-0" : "-ml-2"} ${pathname === "/preferences" ? "" : "lg:hidden"}`}
    onClick={() => {
      const state = window.history.state;
      if (state?.cadenceBack != null || state?.idx > 0) navigate(-1);
      else navigate(personal || pathname === "/preferences" ? "/mine" : "/today", { replace: true });
    }}>
    <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m15 5-7 7 7 7" /></svg>
  </button>;
}
