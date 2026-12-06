/** Register the persistent 512 KB block-aligned media cache Service Worker. */
export function registerMediaCacheSw(): void {
  if (typeof window === "undefined" || !("serviceWorker" in navigator)) return;
  const isLocal = window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1";
  if (window.location.protocol !== "https:" && !isLocal) return;

  window.addEventListener(
    "load",
    () => {
      navigator.serviceWorker
        .register("/media-cache-sw.js", { scope: "/" })
        .catch(() => undefined);
    },
    { once: true },
  );
}
