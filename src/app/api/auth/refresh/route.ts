import { NextRequest, NextResponse } from 'next/server';
import { gatewayFetch } from '@/lib/gateway-fetch';

/**
 * The browser's refresh, for a session this app signed in itself (`pi-login` writes
 * `tec_refresh_token`, HttpOnly, 7 days, host-only).
 *
 * auth-service reads the refresh token from `Authorization: Bearer` ONLY
 * (tec-auth-service `auth.controller.ts`). This route sent it in the body, so every
 * refresh was refused. Fixed 21 Dec 2026 under the C-123 decision (§2 B 4 — Assets is a
 * temporary exception, kept only once proven), the same change as Tec-Commerce #101:
 *
 *   ok          a 2xx with BOTH tokens → the new access AND refresh token are written
 *               (a refresh token is single-use: the old one is spent), tec_user and
 *               tec_csrf re-issued as they were. The body carries the access token only.
 *   refused     400 / 401 / 403 → 401, nothing written. Only this ends the session.
 *   unavailable anything else — 5xx, 408, 429, an unnamed status, a timeout, a network
 *               failure, a 2xx without both tokens, no gateway configured → 503 +
 *               Retry-After, nothing written or cleared: the session may still be good.
 *
 * Every cookie is written host-only, as pi-login creates them: only pi-login stores a
 * refresh token, so only a pi-login session is ever renewed here, and a renewal with a
 * Domain would add a second copy of each cookie beside the first.
 */
const GATEWAY_TIMEOUT_MS = 8_000;
const RETRY_AFTER_S = 5;
const REFUSED = new Set([400, 401, 403]);

const unavailable = (reason: string) => {
  console.error('[refresh] unavailable', { reason: reason.slice(0, 200) });
  return NextResponse.json(
    { error: 'SESSION_REFRESH_UNAVAILABLE', message: 'The session could not be renewed right now. Try again shortly.' },
    { status: 503, headers: { 'Retry-After': String(RETRY_AFTER_S) } },
  );
};

export async function POST(req: NextRequest) {
  const refreshToken = req.cookies.get('tec_refresh_token')?.value;
  if (!refreshToken) {
    return NextResponse.json({ error: 'No refresh token' }, { status: 401 });
  }

  const gateway = process.env.API_GATEWAY_URL ?? '';
  if (!gateway) return unavailable('gateway_not_configured');

  let backendRes: Response;
  try {
    backendRes = await gatewayFetch(`${gateway}/api/v1/auth/refresh`, {
      method:  'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization:  `Bearer ${refreshToken}`,
        ...(process.env.INTERNAL_SECRET && { 'x-internal-key': process.env.INTERNAL_SECRET }),
      },
      cache:  'no-store',
      signal: AbortSignal.timeout(GATEWAY_TIMEOUT_MS),
    });
  } catch (err) {
    return unavailable(err instanceof Error ? `${err.name}: ${err.message}` : String(err));
  }

  const data = (await backendRes.json().catch(() => ({}))) as Record<string, any>;
  if (!backendRes.ok) {
    if (REFUSED.has(backendRes.status)) {
      return NextResponse.json({ error: 'Session expired' }, { status: 401 });
    }
    return unavailable(`gateway_${backendRes.status}`);
  }

  const accessToken = data.token ?? data.accessToken ?? data.data?.token ?? data.data?.accessToken;
  const newRefresh  = data.refreshToken ?? data.data?.refreshToken;
  if (typeof accessToken !== 'string' || !accessToken) return unavailable('no_token_in_response');
  if (typeof newRefresh !== 'string' || !newRefresh)   return unavailable('no_refresh_token_in_response');

  const res = NextResponse.json({ token: accessToken });

  // A session is BOTH cookies, so a refresh renews both.
  //
  // This used to renew the token alone. `tec_user` kept the lifetime the
  // sign-in gave it, so a day later the name cookie expired while the token
  // was still being renewed — a half session: the page opened, and every
  // screen said "Not signed in" with no way to sign in again. The values are
  // re-issued exactly as they are, never invented: a cookie that has already
  // lapsed stays lapsed, and the page guard sends that visitor back through
  // SSO (P6).
  const sessionCookieOpts = {
    httpOnly: false,   // intentional: Pi Browser WebView reads via document.cookie
    secure:   true,
    sameSite: 'none',
    partitioned: true,
    maxAge:   60 * 60 * 24,
    path:     '/',
  } as const;
  res.cookies.set('tec_access_token', accessToken, sessionCookieOpts);
  // The rotated refresh token, exactly as pi-login writes it (HttpOnly, 7 days).
  res.cookies.set('tec_refresh_token', newRefresh, { ...sessionCookieOpts, httpOnly: true, maxAge: 60 * 60 * 24 * 7 });
  for (const name of ['tec_user', 'tec_csrf'] as const) {
    const raw   = req.cookies.get(name)?.value;
    const value = name === 'tec_user' ? onceEncoded(raw) : raw;
    if (value) res.cookies.set(name, value, sessionCookieOpts);
  }

  return res;
}

// `tec_user` as the browser must hold it: JSON, which `cookies.set` encodes once.
// A copy written by the SSO landing before 2026-10-10 was encoded twice and reads
// here as `%7B…`; re-issuing it unchanged renewed, for another day, a cookie that
// getStoredUser() cannot read — a signed-in member shown the sign-in again.
function onceEncoded(value: string | undefined): string | undefined {
  if (!value || value.startsWith('{')) return value;
  try {
    const decoded = decodeURIComponent(value);
    JSON.parse(decoded);
    return decoded;
  } catch {
    return value;
  }
}
