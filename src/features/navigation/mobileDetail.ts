import { createContext, useContext, useLayoutEffect } from "react";

export const MobileDetailContext = createContext<(active: boolean) => void>(() => {});

// The library and its player share one URL. Only the player needs the entire viewport.
export function useMobileDetail(active: boolean) {
  const setDetail = useContext(MobileDetailContext);
  useLayoutEffect(() => {
    if (!active) return;
    setDetail(true);
    return () => setDetail(false);
  }, [active, setDetail]);
}

export function isMobileViewport() {
  return window.matchMedia("(width < 64rem)").matches;
}
