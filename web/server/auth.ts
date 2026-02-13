/**
 * Token-based auth for Vibe Companion.
 * When VIBE_AUTH_TOKEN env is set, all /api/* and /ws/browser/* require valid token.
 * Token can be provided via ?token=xxx (first time) or cookie (after auth).
 */

export const AUTH_COOKIE_NAME = "vibe-auth";
const COOKIE_MAX_AGE = 60 * 60 * 24 * 30; // 30 days

export function getRequiredToken(): string | null {
  const t = process.env.VIBE_AUTH_TOKEN;
  return t && t.length > 0 ? t : null;
}

export function isAuthEnabled(): boolean {
  return getRequiredToken() !== null;
}

/** Extract token from Cookie header. */
export function getTokenFromCookie(cookieHeader: string | null): string | null {
  if (!cookieHeader) return null;
  const match = cookieHeader.match(new RegExp(`${AUTH_COOKIE_NAME}=([^;]+)`));
  return match ? decodeURIComponent(match[1].trim()) : null;
}

/** Extract token from URL query (?token=xxx). */
export function getTokenFromUrl(url: URL): string | null {
  const t = url.searchParams.get("token");
  return t && t.length > 0 ? t : null;
}

export function validateToken(token: string | null): boolean {
  const required = getRequiredToken();
  if (!required) return true; // auth disabled
  return token !== null && token === required;
}

/** Create Set-Cookie header value for successful auth. */
export function makeAuthCookie(token: string): string {
  return `${AUTH_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; Max-Age=${COOKIE_MAX_AGE}; SameSite=Lax`;
}

/** Check request for valid auth. Returns null if ok, or error Response. */
export function checkAuth(req: Request): Response | null {
  if (!isAuthEnabled()) return null;

  const url = new URL(req.url);
  const cookieHeader = req.headers.get("Cookie");
  const tokenFromUrl = getTokenFromUrl(url);
  const tokenFromCookie = getTokenFromCookie(cookieHeader);
  const token = tokenFromUrl || tokenFromCookie;

  if (!validateToken(token)) {
    return new Response(
      JSON.stringify({ error: "Unauthorized", code: "auth_required" }),
      { status: 401, headers: { "Content-Type": "application/json" } },
    );
  }
  return null;
}
