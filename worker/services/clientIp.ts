type HeaderReader = (name: string) => string | undefined;

/**
 * Best-effort client address for rate limiting.
 *
 * The left-most X-Forwarded-For entry is supplied by the client and can be
 * forged freely, so it is never trusted. Preference order:
 * 1. cf-connecting-ip   – set (and overwritten) by Cloudflare's edge.
 * 2. x-real-ip          – set by the reverse proxy (nginx / panel proxy).
 * 3. the right-most X-Forwarded-For hop – appended by the nearest proxy.
 */
export function getClientIp(header: HeaderReader): string {
  const clean = (value: string | undefined) => value?.trim().replace(/^\[|\]$/g, "") || "";
  const cf = clean(header("cf-connecting-ip"));
  if (cf) return cf;
  const real = clean(header("x-real-ip"));
  if (real) return real;
  const forwarded = header("x-forwarded-for");
  if (forwarded) {
    const hops = forwarded.split(",").map((hop) => clean(hop)).filter(Boolean);
    const last = hops[hops.length - 1];
    if (last) return last;
  }
  return "unknown";
}
