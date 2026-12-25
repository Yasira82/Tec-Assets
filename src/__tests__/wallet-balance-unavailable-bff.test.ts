// @vitest-environment node
/**
 * MEA-NEXT-186 — a balance that could not be read is not a balance of 0.
 *
 * The route turned any refusal by wallet-service into `{ balance: 0 }` with a 200, the same
 * fault as the Hub's (Tec-App #350). The bodies below are wallet-service's own shapes: the
 * wallets object itself, unwrapped, with Prisma decimals as strings.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';
import { SignJWT } from 'jose';

const SECRET = 'test-jwt-secret-32-chars-long-xx';
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const wallet = (over: Record<string, unknown> = {}) => ({
  id: 'w-1', balance: '12.5', currency: 'PI', is_primary: true, wallet_address: null, updated_at: '2026-12-25T00:00:00.000Z', ...over,
});

async function ask(gateway: () => Promise<Response>): Promise<Response> {
  vi.stubGlobal('fetch', vi.fn(gateway));
  const token = await new SignJWT({}).setProtectedHeader({ alg: 'HS256' }).setSubject('u-1')
    .setExpirationTime('1h').sign(new TextEncoder().encode(SECRET));
  const { GET } = await import('@/app/api/bff/wallet/balance/route');
  return GET(new NextRequest('http://localhost/api/bff/wallet/balance', { headers: { cookie: `tec_access_token=${token}` } }));
}

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv('JWT_SECRET', SECRET);
  vi.stubEnv('API_GATEWAY_URL', 'http://gw');
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe('BFF: what could not be read is never answered as 0', () => {
  it.each<[string, () => Promise<Response>]>([
    ['wallet refuses the internal key (403)',  async () => json({ success: false, error: { code: 'FORBIDDEN', message: 'Missing or invalid internal key' } }, 403)],
    ['wallet fails (500)',                     async () => json({ success: false, error: { code: 'INTERNAL', message: 'x' } }, 500)],
    ['the gateway cannot reach it (502)',      async () => json({ error: 'Bad Gateway' }, 502)],
    ['200 with no list of wallets',            async () => json({ success: true })],
    ['200 that is not JSON',                   async () => new Response('<html>', { status: 200 })],
    ['a PI wallet with no balance',            async () => json({ wallets: [wallet({ balance: null })] })],
    ['a PI wallet with an unreadable balance', async () => json({ wallets: [wallet({ balance: 'x' })] })],
  ])('%s → 503 WALLET_UNAVAILABLE, no balance', async (_name, gateway) => {
    const res  = await ask(gateway);
    const body = await res.json();
    expect(res.status).toBe(503);
    expect(body.error).toBe('WALLET_UNAVAILABLE');
    expect(body).not.toHaveProperty('balance');
  });

  it('a person with no wallet yet really has 0', async () => {
    const res = await ask(async () => json({ wallets: [] }));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ balance: 0, walletId: null });
  });

  it.each([['0', 0], ['12.5', 12.5]])('a balance of %s is shown as it is', async (balance, shown) => {
    const res = await ask(async () => json({ wallets: [wallet({ balance })] }));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ balance: shown, walletId: 'w-1' });
  });
});
