import { gatewayFetch } from '@/lib/gateway-fetch';

// An item in the marketplace exists once, so it is held for the buyer BEFORE the wallet opens
// (MEA-NEXT-198). asset-service decides who gets it, and answers the price to pay.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A bare UUID is a marketplace listing; everything else Assets sells has a prefix. */
export const isListing = (productId: string): boolean => UUID.test(productId);

export const CANNOT_HOLD = 'This item could not be held for you, so nothing was paid. Try again in a moment.';

export type Held = { ok: true; price: number; reservedUntil: string | null } | { ok: false; status: number; message: string };

const call = (gw: string, token: string, userId: string, listingId: string, what: 'reserve' | 'release') =>
  gatewayFetch(`${gw}/api/assets/marketplace/${encodeURIComponent(listingId)}/${what}`, {
    method: 'POST', cache: 'no-store',
    headers: {
      'Content-Type': 'application/json', Authorization: `Bearer ${token}`,
      ...(process.env.INTERNAL_SECRET && { 'x-internal-key': process.env.INTERNAL_SECRET }),
    },
    body: JSON.stringify({ buyerId: userId }),
  });

/** Anything but a clear yes is a no: without a hold the wallet does not open (P6). */
export async function reserveListing(gw: string, token: string, userId: string, listingId: string): Promise<Held> {
  try {
    const res  = await call(gw, token, userId, listingId, 'reserve');
    const body = await res.json().catch(() => null) as { message?: unknown; data?: { price?: unknown; reserved_until?: unknown } } | null;
    const price = body?.data?.price;
    if (res.ok && typeof price === 'number' && price > 0) {
      const until = body?.data?.reserved_until;
      return { ok: true, price, reservedUntil: typeof until === 'string' ? until : null };
    }
    const refused = res.status === 409 && typeof body?.message === 'string';
    if (res.status === 401) return { ok: false, status: 401, message: 'Your session ended. Sign in again.' };
    return { ok: false, status: refused ? 409 : 503, message: refused ? String(body?.message) : CANNOT_HOLD };
  } catch {
    return { ok: false, status: 503, message: CANNOT_HOLD };
  }
}

/** Best effort: a hold nobody released ends by itself. */
export async function releaseListing(gw: string, token: string, userId: string, listingId: string): Promise<void> {
  await call(gw, token, userId, listingId, 'release').catch(() => undefined);
}
