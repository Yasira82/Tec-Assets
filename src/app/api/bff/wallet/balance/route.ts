import { AppError, createHandler, GATEWAY_URL } from '@/lib/bff/createHandler';
import { gatewayFetch } from '@/lib/gateway-fetch';
import { log } from '@/lib/observability/logger';

/**
 * wallet-service did not give a balance we can trust: refused, down, or unreadable.
 * Never answered as 0 (MEA-NEXT-186): that told people their money was gone (P6).
 */
const unavailable = (why: string): AppError => {
  log.error('wallet.balance.unavailable', { why });
  return new AppError('Balance is not available right now', 503, 'WALLET_UNAVAILABLE');
};

export const GET = createHandler({
  requireAuth: true,
  handler: async ({ ctx, req }) => {
    const token = req.cookies.get('tec_access_token')?.value ?? '';

    const res = await gatewayFetch(
      `${GATEWAY_URL}/api/wallets?userId=${encodeURIComponent(ctx.userId)}`,
      {
        headers: {
          'Authorization': `Bearer ${token}`,
          'x-request-id':  ctx.requestId,
        },
        cache: 'no-store',
      },
    );

    if (!res.ok) throw unavailable(`gateway ${res.status}`);

    const data = await res.json().catch(() => null);

    interface Wallet {
      id: string; balance: number | string; currency: string;
      is_primary: boolean; wallet_address: string | null; updated_at: string;
    }

    const list: unknown = data?.wallets ?? data?.data?.wallets;
    if (!Array.isArray(list)) throw unavailable('no list of wallets in the answer');
    const wallets   = list as Wallet[];
    const piWallets = wallets.filter(w => w.currency === 'PI');
    const primary   = piWallets
      .sort((a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime())
      .find(w => w.is_primary) ?? piWallets[0] ?? wallets[0];

    // No wallet yet is a real 0: one is created with the person's first sale.
    if (!primary) return { balance: 0, currency: 'PI', address: null, walletId: null };

    const raw     = String(primary.balance ?? '').trim();
    const balance = Number(raw);
    if (raw === '' || !Number.isFinite(balance)) throw unavailable('unreadable balance');

    return {
      balance,
      currency: primary.currency       ?? 'PI',
      address:  primary.wallet_address ?? null,
      walletId: primary.id             ?? null,
    };
  },
});
