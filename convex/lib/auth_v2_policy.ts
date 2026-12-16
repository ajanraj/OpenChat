// Keep a complete 300-second chat request within its bearer lifetime. The
// browser requests a fresh token with at least 360 seconds of headroom.
export const V2_ACCESS_TOKEN_TTL_SECONDS = 600;
export const V2_ACCESS_TOKEN_LEEWAY_SECONDS = 360;
export const V2_SESSION_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

export const googleV2AllowedOrigins = (
  enabled: string | undefined,
  siteUrl: string | undefined
): string[] => {
  if (enabled !== "true" || siteUrl === undefined) {
    return [];
  }
  try {
    const url = new URL(siteUrl.trim());
    const secure = url.protocol === "https:";
    const localDev =
      url.protocol === "http:" && LOOPBACK_HOSTS.has(url.hostname);
    // Require a bare origin and no user info. HTTP is for loopback only.
    return (secure || localDev) && url.href === `${url.origin}/`
      ? [url.origin]
      : [];
  } catch {
    return [];
  }
};
