import { resolveApiUrl } from "../native/nativeApp";
import { getOfflineMediaUri } from "./offlineMediaStore";
import { signMediaUrl } from "./mediaTicketState";

let mediaBase = "";

/** Optional CDN origin, such as https://media.example.com. Empty means same-origin /api/media. */
export function setMediaBaseUrl(url: string) {
  mediaBase = url.replace(/\/$/, "");
}

const STREAMED = [
  /^\/englishpod\/englishpod-dialogue-\d{4}\.mp3$/,
  /^\/american-english\/(starter|beginner|intermediate|advanced)-\d{3}\.mp3$/,
  /^\/podcasts\/[^/]+\.(m4a|mp3|mp4|aac|wav)$/i,
  /^\/novels\/vol-[1-6]\/[^/]+\.mp3$/i,
  /^\/shows\/[^/]+\.(mp4|m4v|webm|mov)$/i,
  /^\/family-sentences\/[^/]+\.mp3$/i,
];

/**
 * Turn a stored media path into a playable URL.
 * Local files stay on this machine via /api/media; a CDN base is used once Cloudflare R2 is configured.
 */
export function resolveMediaUrl(url: string | null | undefined): string {
  if (!url) return "";
  const offlineUri = getOfflineMediaUri(url);
  if (offlineUri) return offlineUri;
  if (/^https?:\/\//i.test(url)) return url;
  const path = url.startsWith("/") ? url : `/${url}`;
  const clean = path.split("?")[0];
  if (!STREAMED.some((pattern) => pattern.test(clean))) return resolveApiUrl(path);
  if (mediaBase) return `${mediaBase}${clean}`;
  return signMediaUrl(resolveApiUrl(`/api/media${clean}`));
}
