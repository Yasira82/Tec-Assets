import { z } from 'zod';
import { createHandler, GATEWAY_URL } from '@/lib/bff/createHandler';
import { releaseListing, reserveListing } from '@/lib/server/reserve-listing';

const schema = z.object({ listing_id: z.string().uuid() });

/** POST — hold this item for the signed-in buyer. The answer's price is the one to pay. */
export const POST = createHandler({
  schema,
  handler: async ({ input, ctx, req }) => {
    const held = await reserveListing(GATEWAY_URL, req.cookies.get('tec_access_token')?.value ?? '', ctx.userId, input.listing_id);
    return held.ok
      ? Response.json({ price: held.price, reserved_until: held.reservedUntil })
      : Response.json({ message: held.message }, { status: held.status });
  },
});

/** DELETE — they closed the wallet without paying. */
export const DELETE = createHandler({
  schema,
  handler: async ({ input, ctx, req }) => {
    await releaseListing(GATEWAY_URL, req.cookies.get('tec_access_token')?.value ?? '', ctx.userId, input.listing_id);
    return { ok: true };
  },
});
