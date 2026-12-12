export type Env = {
  MEDIA_ROOT: string;
  DEEPSEEK_API_KEY?: string;
  DEEPSEEK_MODEL?: string;
  PUBLIC_CARDS_CDN_URL?: string;
  PUBLIC_MEDIA_CDN_URL?: string;
  ADMIN_USERNAME?: string;
  ADMIN_PASSWORD?: string;
  ALLOW_OPEN_REGISTRATION?: string;
  REGISTRATION_INVITE_CODE?: string;
  AI_DAILY_QUOTA?: string;
  /** "true" makes /api/media/* require a session cookie or a signed ticket. Default off for old Android builds. */
  REQUIRE_MEDIA_AUTH?: string;
  /** HMAC secret for media tickets (>= 16 chars). Optional; a per-process random secret is used otherwise. */
  MEDIA_SIGNING_SECRET?: string;
  /** "false" disables the login gate (local development without MySQL). */
  AUTH_REQUIRED?: string;
};
