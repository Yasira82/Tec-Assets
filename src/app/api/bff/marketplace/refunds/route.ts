import { z } from 'zod';
import { createHandler, GATEWAY_URL, gatewayGet } from '@/lib/bff/createHandler';
import { gatewayFetch } from '@/lib/gateway-fetch';

// π this person paid in Assets for something they did not get. commerce-service holds the
// desk (one place money leaves by hand); who is asking is the token's.
const BASE = '/api/commerce/asset-refunds';
const headers = (token: string) => ({
  'Content-Type': 'application/json', Authorization: `Bearer ${token}`,
  ...(process.env.INTERNAL_SECRET && { 'x-internal-key': process.env.INTERNAL_SECRET }),
});
const words = (d: unknown): string => {
  const m = (d as { message?: unknown } | null)?.message;
  return typeof m === 'string' ? m : '';
};

export const GET = createHandler({
  handler: async ({ req }) => {
    const res  = await gatewayGet(`${GATEWAY_URL}${BASE}/mine`, { headers: headers(req.cookies.get('tec_access_token')?.value ?? '') });
    const data = await res.json().catch(() => null) as { data?: { refunds?: unknown } } | null;
    if (!res.ok || !Array.isArray(data?.data?.refunds)) return Response.json({ error: 'UNAVAILABLE' }, { status: 502 });
    return Response.json({ refunds: data.data.refunds }, { headers: { 'Cache-Control': 'no-store' } });
  },
});

export const PUT = createHandler({
  schema: z.object({ id: z.string().uuid(), wallet_address: z.string().trim().min(1).max(100) }),
  handler: async ({ input, req }) => {
    const res = await gatewayFetch(`${GATEWAY_URL}${BASE}/${input.id}/refund-address`, {
      method: 'PUT', cache: 'no-store', headers: headers(req.cookies.get('tec_access_token')?.value ?? ''),
      body: JSON.stringify({ wallet_address: input.wallet_address }),
    });
    const data = await res.json().catch(() => null) as { data?: { refund?: unknown } } | null;
    if (res.ok && data?.data?.refund) return Response.json({ refund: data.data.refund });
    // A 503 there says the wallet could not be checked and that nothing was saved.
    const say = res.status < 500 || res.status === 503 ? words(data) : '';
    return Response.json({ message: say }, { status: res.ok || res.status >= 500 ? 502 : res.status });
  },
});
