import { useEffect, useRef } from "react";

// A sibling of the page so transforms and long-list rendering cannot reposition it.
export function BackToTop() {
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const element = button.current!;
    const nav = document.querySelector(".mobile-navigation");
    const position = () => {
      element.style.bottom = Math.max(24, (nav?.getBoundingClientRect().height || 0) + 16) + "px";
    };
    const visibility = () => {
      const hide = window.scrollY < Math.max(360, window.innerHeight * 0.8);
      if (element.hidden !== hide) element.hidden = hide;
    };
    const observer = new ResizeObserver(position);
    if (nav) observer.observe(nav);
    position();
    visibility();
    window.addEventListener("scroll", visibility, { passive: true });
    window.addEventListener("resize", visibility);
    return () => {
      observer.disconnect();
      window.removeEventListener("scroll", visibility);
      window.removeEventListener("resize", visibility);
    };
  }, []);
  return <button ref={button} type="button" hidden aria-label="回到顶部" title="回到顶部"
    className="back-to-top no-print fixed right-4 z-30 size-11 rounded-full md:right-7"
    onClick={() => {
      window.scrollTo({top:0, behavior:matchMedia("(prefers-reduced-motion: reduce)").matches || scrollY > innerHeight * 5 ? "instant" : "smooth"});
      document.querySelector("main")?.focus({preventScroll:true});
    }}>
    <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M5 4h14M12 20V9m-6 6 6-6 6 6"/>
    </svg>
  </button>;
}
