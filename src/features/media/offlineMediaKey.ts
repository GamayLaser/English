/** A CDN URL, raw media path and /api/media route identify the same file. */
export function normalizeRemoteKey(url: string): string {
  if (!url || /^(?:file|content|capacitor|blob|data):/i.test(url)) return "";
  let path: string;
  try {
    path = new URL(url, "https://media.invalid").pathname;
    path = decodeURI(path);
  } catch { return ""; }
  if (/\/(?:_capacitor_file_|_capacitor_content_)\//.test(path)) return "";
  return path.replace(/^\/api\/media(?=\/)/, "");
}

export function offlineDownloadPath(url: string): string {
  if (/^https?:\/\//i.test(url)) return new URL(url).href;
  const key = normalizeRemoteKey(url);
  if (!/^\/(novels|podcasts|shows|american-english|englishpod|family-sentences)\//.test(key)) {
    throw new Error("下载地址不是有效的远程媒体");
  }
  // URL.pathname escapes spaces/Unicode while preserving existing percent encoding.
  const path = new URL(url, "https://media.invalid").pathname.replace(/^\/api\/media(?=\/)/, "");
  return `/api/media${path}`;
}
