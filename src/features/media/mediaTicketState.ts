/**
 * In-memory signed media ticket (see worker/services/mediaSigning.ts).
 * Kept dependency-free so players, downloads and tests can import it.
 * URLs are only signed while the server reports REQUIRE_MEDIA_AUTH=true, so
 * with the flag off every media URL stays byte-for-byte unchanged.
 */
export type MediaTicket = { uid: string; exp: number; sig: string };

let ticket: MediaTicket | null = null;
let required = false;

export function setMediaTicket(next: MediaTicket | null) {
  ticket = next;
}

export function getMediaTicket(): MediaTicket | null {
  return ticket;
}

export function setMediaAuthRequired(value: boolean) {
  required = value;
}

export function isMediaAuthRequiredClient(): boolean {
  return required;
}

/** Append ?uid&exp&sig to an /api/media URL. Range requests are unaffected; the SW cache keys on the path. */
export function signMediaUrl(url: string, nowMs = Date.now()): string {
  if (!required || !ticket || !url) return url;
  if (ticket.exp * 1000 <= nowMs) return url;
  if (!/^(?:https?:\/\/[^/]+)?\/api\/media\//.test(url)) return url;
  const hashIndex = url.indexOf("#");
  const base = hashIndex >= 0 ? url.slice(0, hashIndex) : url;
  const [path, query = ""] = base.split("?");
  const params = new URLSearchParams(query);
  params.set("uid", ticket.uid);
  params.set("exp", String(ticket.exp));
  params.set("sig", ticket.sig);
  return `${path}?${params.toString()}`;
}
