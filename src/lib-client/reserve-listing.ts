const csrf = (): string => document.cookie.match(/(?:^|;\s*)tec_csrf=([^;]*)/)?.[1] ?? '';
const send = (method: 'POST' | 'DELETE', listingId: string) => fetch('/api/bff/marketplace/reserve', {
  method, credentials: 'include', headers: { 'Content-Type': 'application/json', 'x-csrf-token': csrf() }, body: JSON.stringify({ listing_id: listingId }),
});
const NOT_HELD = 'This item could not be held for you, so nothing was paid. Try again in a moment.';

/** Hold it before the wallet opens, here or in the Hub. The price is the one to pay. */
export async function holdListing(listingId: string): Promise<{ price: number } | { refused: string }> {
  try {
    const res = await send('POST', listingId);
    const d   = await res.json().catch(() => null) as { price?: unknown; message?: unknown } | null;
    if (res.ok && typeof d?.price === 'number') return { price: d.price };
    return { refused: typeof d?.message === 'string' && d.message ? d.message : NOT_HELD };
  } catch { return { refused: NOT_HELD }; }
}

/** They closed the wallet: the next buyer need not wait for the hold to run out. */
export const freeListing = (listingId: string): void => { void send('DELETE', listingId).catch(() => undefined); };
