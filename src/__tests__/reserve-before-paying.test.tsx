/** MEA-NEXT-198: an item is held for the buyer before any wallet opens, and π that bought nothing comes back. */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { SignJWT } from 'jose';

const pay = vi.hoisted(() => ({ createPaymentRecord: vi.fn(), createU2APayment: vi.fn(), hub: vi.fn() }));
vi.mock('@/lib/pi-payment', () => ({ createPaymentRecord: pay.createPaymentRecord, createU2APayment: pay.createU2APayment }));
vi.mock('@yasser172/tec-ui/payment', () => ({ handleBuy: pay.hub }));

import { useAssetsPage } from '@/app/app/hooks/useAssetsPage';
import { MarketplaceCard } from '@/app/app/components/MarketplaceCard';
import { RefundsCard, type AssetRefund } from '@/app/app/components/RefundsCard';
import { LocaleProvider } from '@/lib/i18n';
import { ar } from '@/lib/i18n/ar';
import type { Listing } from '@/app/app/types';

const L = '44444444-4444-4444-8444-444444444444', USER = '11111111-1111-4111-8111-111111111111', R = '77777777-7777-4777-8777-777777777777';
const LISTING = { id: L, asset_id: 'a', seller_id: 's', price: 5, currency: 'PI', status: 'active', title: 'Sunset', description: '', category: 'nft', created_at: '' } as unknown as Listing;
type Win = { __TEC_PI_READY?: boolean; __TEC_PI_FOREIGN_SESSION?: boolean };
const win = window as unknown as Win;
type Call = [string, RequestInit | undefined];

describe('buying in the marketplace', () => {
  let calls: Call[], reserve: () => Response;
  beforeEach(() => {
    localStorage.clear(); calls = []; reserve = () => Response.json({ price: 5 }); win.__TEC_PI_READY = true; win.__TEC_PI_FOREIGN_SESSION = false;
    pay.createPaymentRecord.mockResolvedValue('int-1'); pay.createU2APayment.mockResolvedValue({ status: 'completed', success: true, paymentId: 'p', txid: 't' });
    vi.stubGlobal('fetch', vi.fn(async (u: RequestInfo | URL, i?: RequestInit) => {
      calls.push([String(u), i]);
      return String(u).endsWith('/reserve') && i?.method === 'POST' ? reserve() : Response.json({ data: [], listings: [], purchases: [] });
    }));
  });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); delete win.__TEC_PI_READY; delete win.__TEC_PI_FOREIGN_SESSION; });
  const buy = async (l = LISTING) => { const { result } = renderHook(() => useAssetsPage()); await act(async () => { await result.current.handleBuy(l); }); return result.current; };
  const sent = (method: string) => calls.filter(([u, i]) => u.endsWith('/reserve') && i?.method === method).map(([, i]) => JSON.parse(String(i?.body)));

  it('held first, then the wallet', async () => {
    reserve = () => { expect(pay.createPaymentRecord).not.toHaveBeenCalled(); return Response.json({ price: 5 }); };
    await buy();
    expect(sent('POST')).toEqual([{ listing_id: L }]);
    expect(pay.createU2APayment).toHaveBeenCalledTimes(1);
    expect(sent('DELETE')).toEqual([]);
  });
  it('someone else has it: said, and no wallet opens here or in the Hub', async () => {
    reserve = () => Response.json({ message: 'Someone else is paying for this right now.' }, { status: 409 });
    expect((await buy()).toast?.msg).toMatch(/Someone else/);
    win.__TEC_PI_FOREIGN_SESSION = true; await buy();
    expect(pay.createPaymentRecord).not.toHaveBeenCalled(); expect(pay.hub).not.toHaveBeenCalled();
  });
  it('an answer that is not a clear yes opens nothing', async () => {
    for (const answer of [() => Response.json({}), () => new Response('x', { status: 502 }), () => { throw new Error('down'); }]) {
      reserve = answer; expect((await buy()).toast?.msg).toMatch(/nothing was paid/);
    }
    expect(pay.createPaymentRecord).not.toHaveBeenCalled();
  });
  it('through the Hub it is held too', async () => {
    win.__TEC_PI_FOREIGN_SESSION = true; await buy();
    expect(sent('POST')).toHaveLength(1); expect(pay.hub).toHaveBeenCalledWith(expect.objectContaining({ amount: 5, productId: L }));
  });
  it('a price that changed is shown before it is paid, and the hold is given back', async () => {
    reserve = () => Response.json({ price: 9 });
    expect((await buy()).toast?.msg).toContain('9π');
    expect(pay.createPaymentRecord).not.toHaveBeenCalled(); expect(sent('DELETE')).toEqual([{ listing_id: L }]);
  });
  it('closing the wallet frees it; an error does not, since the π may have gone', async () => {
    pay.createU2APayment.mockResolvedValueOnce({ status: 'cancelled', success: false }); await buy();
    expect(sent('DELETE')).toHaveLength(1);
    pay.createU2APayment.mockResolvedValueOnce({ status: 'error', success: false, message: 'x' }); await buy();
    expect(sent('DELETE')).toHaveLength(1);
  });
  it('a refused cancel tells the seller why', async () => {
    const { result } = renderHook(() => useAssetsPage()); await act(async () => {});
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ message: 'A buyer is paying for this right now' }, { status: 409 })));
    act(() => result.current.setCancellingListing(LISTING));
    await act(async () => { await result.current.handleCancelConfirm(); });
    expect(result.current.toast).toEqual({ msg: 'A buyer is paying for this right now', type: 'error' });
  });
  it('the Buy button works again after a refusal', async () => {
    const onBuy = vi.fn(async () => {});
    render(<LocaleProvider><MarketplaceCard listing={LISTING} currentUserId="me" onBuy={onBuy} onEditPrice={() => {}} onCancel={() => {}} /></LocaleProvider>);
    const button = () => screen.getAllByRole('button').find((b) => /buy/i.test(b.textContent ?? ''))!;
    await act(async () => { fireEvent.click(button()); }); await act(async () => { fireEvent.click(button()); });
    expect(onBuy).toHaveBeenCalledTimes(2);
  });
});

describe('the routes', () => {
  const gateway = vi.fn();
  const token = () => new SignJWT({}).setProtectedHeader({ alg: 'HS256' }).setSubject(USER).setExpirationTime('1h').sign(new TextEncoder().encode('test-jwt-secret'));
  const req = async (body: unknown) => {
    const t = await token();
    const jar: Record<string, string> = { tec_access_token: t, tec_user: encodeURIComponent(JSON.stringify({ id: USER })) };
    return { cookies: { get: (n: string) => (jar[n] ? { value: jar[n] } : undefined), getAll: () => [] }, headers: { get: () => null }, json: async () => body, url: 'https://assets.tecosystem.app/x' } as never;
  };
  const to = (part: string) => gateway.mock.calls.filter(([u]) => String(u).includes(part)).map(([u, i]) => [String(u), i?.body ? JSON.parse(i.body) : null, i?.method]);
  beforeEach(() => {
    vi.resetModules(); gateway.mockReset(); vi.stubGlobal('fetch', gateway);
    process.env.API_GATEWAY_URL = 'https://gw'; process.env.INTERNAL_SECRET = 's'; process.env.JWT_SECRET = 'test-jwt-secret';
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  it('no payment is created for an item that is not held, whatever the screen did', async () => {
    gateway.mockResolvedValue(Response.json({ message: 'Someone else is paying' }, { status: 409 }));
    const { POST } = await import('@/app/api/bff/payment/create/route');
    const res = await POST(await req({ amount: 5, product_id: L }));
    expect([res.status, (await res.json()).message]).toEqual([409, 'Someone else is paying']);
    expect(to('/api/payment/create')).toEqual([]);
    expect(to('/reserve')).toEqual([[`https://gw/api/assets/marketplace/${L}/reserve`, { buyerId: USER }, 'POST']]);
  });
  it("the amount is the listing's own, not the browser's", async () => {
    gateway.mockImplementation(async (u: string) => Response.json(u.endsWith('/reserve') ? { data: { price: 5 } } : { id: 'x' }));
    const { POST } = await import('@/app/api/bff/payment/create/route');
    await POST(await req({ amount: 0.01, product_id: L }));
    expect(to('/api/payment/create')[0]![1].amount).toBe(5);
  });
  it('a mint is not a listing and is not held', async () => {
    gateway.mockImplementation(async () => Response.json({ id: 'x' }));
    const { POST } = await import('@/app/api/bff/payment/create/route');
    await POST(await req({ amount: 1, product_id: `domain-nft:${L}` }));
    expect(to('/reserve')).toEqual([]); expect(to('/api/payment/create')[0]![1].amount).toBe(1);
  });
  it('a backend without holds yet is a no, not a yes', async () => {
    gateway.mockResolvedValue(Response.json({ message: 'Cannot POST /x' }, { status: 404 }));
    const { POST } = await import('@/app/api/bff/marketplace/reserve/route');
    const res = await POST(await req({ listing_id: L }));
    expect(res.status).toBe(503); expect((await res.json()).message).toMatch(/nothing was paid/);
  });
  it("a refused cancel keeps its status", async () => {
    gateway.mockResolvedValue(Response.json({ message: 'A buyer is paying' }, { status: 409 }));
    const { PATCH } = await import('@/app/api/bff/marketplace/cancel/route');
    expect((await PATCH(await req({ listingId: L }))).status).toBe(409);
  });
  it('refunds: only my own list, and my wallet goes with the words of a refusal', async () => {
    gateway.mockResolvedValue(Response.json({ data: { refunds: [] } }));
    const route = await import('@/app/api/bff/marketplace/refunds/route');
    expect(await (await route.GET(await req({}))).json()).toEqual({ refunds: [] });
    expect(to('/mine')[0]![0]).toBe('https://gw/api/commerce/asset-refunds/mine');
    gateway.mockResolvedValue(Response.json({ message: 'This wallet is not on the Pi Mainnet yet' }, { status: 400 }));
    const res = await route.PUT(await req({ id: R, wallet_address: 'G1' }));
    expect([res.status, (await res.json()).message]).toEqual([400, 'This wallet is not on the Pi Mainnet yet']);
    gateway.mockResolvedValue(new Response('x', { status: 404 }));
    expect((await route.GET(await req({}))).status).toBe(502);
    gateway.mockResolvedValue(Response.json({}));
    expect((await route.PUT(await req({ id: R, wallet_address: 'G1' }))).status).toBe(502);
  });
});

describe('money coming back', () => {
  const row = (o: Partial<AssetRefund>): AssetRefund => ({ id: R, title: 'Sunset', amount: '5.00000000', status: 'DUE', refund_address: null, refund_tx_id: null, close_note: null, ...o });
  const show = async (rows: AssetRefund[], put: () => Response = () => Response.json({ refund: {} })) => {
    const f = vi.fn(async (_u: string, i?: RequestInit) => (i?.method === 'PUT' ? put() : Response.json({ refunds: rows })));
    vi.stubGlobal('fetch', f);
    const { container } = render(<LocaleProvider><RefundsCard /></LocaleProvider>); await act(async () => {});
    return { f, container };
  };
  beforeEach(() => { localStorage.clear(); });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it('shows nothing to someone who is owed nothing', async () => { expect((await show([])).container.textContent).toBe(''); });
  it('asks for the wallet, sends it, and says what was wrong with it', async () => {
    const { f } = await show([row({})], () => Response.json({ message: 'One character is wrong' }, { status: 400 }));
    fireEvent.change(screen.getByLabelText('Your Pi wallet address'), { target: { value: ' GABC ' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Send it to this wallet' })); });
    expect(JSON.parse(String(f.mock.calls.find((c) => c[1]?.method === 'PUT')![1]!.body))).toEqual({ id: R, wallet_address: 'GABC' });
    expect(screen.getByRole('alert').textContent).toBe('One character is wrong');
  });
  it('"sent" only when it was, with the transfer; and the reason when it was closed', async () => {
    const { container } = await show([row({ refund_address: 'GWAIT' }), row({ id: 'b', status: 'REFUNDED', refund_tx_id: 'ab' }), row({ id: 'c', status: 'CLOSED', close_note: 'my own test' })]);
    expect(container.textContent!.match(/Sent back/g)).toHaveLength(1);
    expect(container.textContent).toContain('GWAIT'); expect(container.textContent).toContain('my own test');
    expect(screen.getByRole('link').getAttribute('href')).toMatch(/transactions\/ab$/);
    expect(screen.queryByRole('textbox')).toBeNull();
  });
  it('in Arabic, right to left', async () => {
    localStorage.setItem('tec_locale', 'ar'); const { container } = await show([row({})]);
    await waitFor(() => expect(container.textContent).toContain(ar.refunds.why));
    expect(container.querySelector('section')!.dir).toBe('rtl');
  });
});
