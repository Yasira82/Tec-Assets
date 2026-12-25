/** MEA-NEXT-186 — the screen's side: a balance that could not be read says so, and a real one says what it is. */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, renderHook, waitFor } from '@testing-library/react';
import { PortfolioTab } from '@/app/app/components/PortfolioTab';
import { BalanceTile } from '@/app/app/components/BalanceTile';
import { LocaleProvider } from '@/lib/i18n';
import { en } from '@/lib/i18n/en';

vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn() }) }));

const zero = { balance: 0, currency: 'PI', walletId: null };
const answer = (balance: Response) => vi.stubGlobal('fetch', vi.fn(async (url: RequestInfo | URL) =>
  String(url).includes('/wallet/balance') ? balance.clone() : Response.json({ data: [], listings: [], purchases: [] })));

beforeEach(() => { localStorage.clear(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const tile = (props: Parameters<typeof BalanceTile>[0]) =>
  render(<LocaleProvider><BalanceTile {...props} /></LocaleProvider>).container.textContent;

describe('the balance tile', () => {
  it('says it is not available, never 0', () => {
    const text = tile({ wallet: null, failed: true, hidden: false });
    expect(text).toContain(en.assets.balanceUnavailable);
    expect(text).not.toContain('0.00');
  });
  it('shows a real 0, named as the TEC balance and not as Pi', () => {
    const text = tile({ wallet: zero, failed: false, hidden: false });
    expect(text).toContain('0.00 π');
    expect(text).toContain(en.assets.tecBalance);
  });
  it('shows a dash while it is loading', () => {
    expect(tile({ wallet: null, failed: false, hidden: false })).toContain('—');
  });
  it('hides the number when the person asked for that', () => {
    const text = tile({ wallet: { ...zero, balance: 7 }, failed: false, hidden: true });
    expect(text).toContain('****');
    expect(text).not.toContain('7.00');
  });
});

it('the portfolio tab uses it and says what the balance is', () => {
  render(<LocaleProvider><PortfolioTab assets={[]} wallet={null} walletFailed showValues hideBalance={false} /></LocaleProvider>);
  expect(screen.getByText(en.assets.balanceUnavailable)).toBeTruthy();
  expect(screen.getByText(en.assets.balanceNote)).toBeTruthy();
});

describe('useAssetsPage', () => {
  const page = async () => {
    const { useAssetsPage } = await import('@/app/app/hooks/useAssetsPage');
    const { result } = renderHook(() => useAssetsPage());
    await waitFor(() => expect(result.current.dataLoading).toBe(false));
    return result;
  };
  it('marks a refused balance as failed', async () => {
    answer(Response.json({ error: 'WALLET_UNAVAILABLE' }, { status: 503 }));
    const r = await page();
    expect(r.current.walletFailed).toBe(true);
    expect(r.current.wallet).toBeNull();
  });
  it('keeps a balance that loaded when only the assets list failed', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: RequestInfo | URL) => {
      if (String(url).includes('/assets/list')) throw new TypeError('network');
      return Response.json(String(url).includes('/wallet/balance') ? { ...zero, balance: 7 } : {});
    }));
    const r = await page();
    expect(r.current.walletFailed).toBe(false);
    expect(r.current.wallet?.balance).toBe(7);
  });
  it('marks a balance request that never answered as failed', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: RequestInfo | URL) => {
      if (String(url).includes('/wallet/balance')) throw new TypeError('network');
      return Response.json({ data: [{ id: 'a-1' }] });
    }));
    const r = await page();
    expect(r.current.walletFailed).toBe(true);
    expect(r.current.assets).toHaveLength(1);
  });
  it('does not mark a real 0', async () => {
    answer(Response.json(zero));
    const r = await page();
    expect(r.current.walletFailed).toBe(false);
    expect(r.current.wallet?.balance).toBe(0);
  });
});
