import { createHandler, GATEWAY_URL } from '@/lib/bff/createHandler';
import { gatewayFetch } from '@/lib/gateway-fetch';

export const PATCH = createHandler({
  requireAuth: true,
  handler: async ({ ctx, req }) => {
    const token = req.cookies.get('tec_access_token')?.value ?? '';
    const body  = await req.json();

    if (!body.listingId) {
      return Response.json({ error: 'listingId required' }, { status: 400 });
    }

    const res = await gatewayFetch(
      `${GATEWAY_URL}/api/assets/marketplace/${body.listingId}/cancel`,
      {
        method:  'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization:  `Bearer ${token}`,
          'x-request-id': ctx.requestId,
        },
        body: JSON.stringify({ sellerId: ctx.userId }),
      },
    );

    // The status with it: a refusal (a buyer is paying) must not reach the seller as "cancelled".
    const data = await res.json().catch(() => ({}));
    return Response.json(data, { status: res.status });
  },
});
