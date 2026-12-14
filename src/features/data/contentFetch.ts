import { isAndroidApp, resolveApiUrl } from "../native/nativeApp";

declare const __CADENCE_REVISIONS__: Record<string, string>;
const bundled = typeof __CADENCE_REVISIONS__ === "undefined" ? {} : __CADENCE_REVISIONS__;
let manifest: Promise<Record<string, string>> | undefined;

// Bound network waits, including body reads. Never fetch executable code or send auth data.
export async function onlineFile(url: string, timeout: number, signal?: AbortSignal | null, fresh = false) {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  signal?.addEventListener("abort", cancel, { once: true });
  const timer = setTimeout(cancel, timeout);
  try {
    if (signal?.aborted) cancel();
    const response = await fetch(url, {
      signal: controller.signal, credentials: "omit", cache: fresh ? "no-cache" : "default",
    });
    const type = response.headers.get("content-type") || "";
    if (!response.ok || type.includes("text/html")) throw new Error("静态内容不可用");
    const data = await response.arrayBuffer();
    return new Response(data, { headers: { "Content-Type": type } });
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", cancel);
  }
}

function versions() {
  // Keep a single manifest for the session so directories and text use the same revision.
  return manifest ??= onlineFile(resolveApiUrl("/content-revisions.json"), 2200, undefined, true)
    .then(r => r.json())
    .then(data => data?.schema === 1 && data.revisions ? data.revisions : {})
    .catch(() => { manifest = undefined; return {}; });
}

export async function contentFetch(path: string, init?: RequestInit): Promise<Response> {
  const [file] = path.split("?");
  const family = file.split("/")[1];
  if (!Object.hasOwn(bundled, family) || !/^\/[\w-]+\/[^?#]+\.(json|vtt|srt)$/i.test(file) ||
      /\.\.|\\|%2e|%2f|%5c/i.test(file)) return fetch(path, init);
  const local = bundled[family];
  const asset = (version: string) => path + (path.includes("?") ? "&" : "?") + "content=" + version;
  if (!isAndroidApp()) return fetch(asset(local), init);
  const version = navigator.onLine === false ? undefined : (await versions())[family];
  if (version && /^[a-f0-9]{16}$/.test(version) && version !== local) {
    try {
      const result = await onlineFile(resolveApiUrl(asset(version)), 12000, init?.signal);
      if (file.endsWith(".json") && !result.headers.get("content-type")?.includes("json")) throw new Error();
      return result;
    } catch (error) {
      if (init?.signal?.aborted) throw error;
    }
  }
  return fetch(path, init);
}
