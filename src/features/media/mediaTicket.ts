import { nativeAuthHeaders, resolveApiUrl } from "../native/nativeApp";
import { setMediaAuthRequired, setMediaTicket, type MediaTicket } from "./mediaTicketState";

let timer: number | undefined;
let generation = 0;

async function fetchTicket(): Promise<MediaTicket | null> {
  const res = await fetch(resolveApiUrl("/api/media-ticket"), {
    credentials: "include",
    cache: "no-store",
    headers: { ...nativeAuthHeaders() },
  });
  if (!res.ok) return null;
  const body = (await res.json()) as { ticket?: MediaTicket };
  return body.ticket ?? null;
}

/**
 * Keep a valid signed media ticket while the server requires media auth.
 * Refreshes one hour before expiry and retries after network failures.
 */
export function startMediaTicketRefresh(required: boolean) {
  stopMediaTicketRefresh();
  setMediaAuthRequired(required);
  if (!required) return;
  const current = ++generation;
  const schedule = (ms: number) => {
    timer = window.setTimeout(() => void run(), Math.max(30_000, ms));
  };
  const run = async () => {
    try {
      const next = await fetchTicket();
      if (current !== generation) return;
      if (next) {
        setMediaTicket(next);
        schedule(next.exp * 1000 - Date.now() - 60 * 60 * 1000);
        return;
      }
    } catch {
      /* offline: retry below */
    }
    if (current === generation) schedule(60_000);
  };
  void run();
}

export function stopMediaTicketRefresh() {
  generation++;
  if (timer !== undefined) window.clearTimeout(timer);
  timer = undefined;
  setMediaTicket(null);
}
