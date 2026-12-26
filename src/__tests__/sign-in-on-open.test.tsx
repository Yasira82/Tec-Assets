/**
 * Opened at its own page, in Pi Browser, with no session: the app stays where it is and signs the visitor in itself.
 *
 * It used to leave for the Hub and come back through the sign-in callback. Pi often did not take that tab as the app's
 * own, and the first payment then hung (owner, 2026-12-23).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, waitFor, cleanup, act } from '@testing-library/react';
import { renderHook } from '@testing-library/react';
import { NextRequest } from 'next/server';
import { isPiBrowser } from '@/lib/pi/pi-browser';

const replace = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace }) }));

const PI      = 'Mozilla/5.0 (Linux; Android 14; SM-A155F) AppleWebKit/537.36 Chrome/131 Mobile Safari/537.36 PiBrowser/1.9';
const WEBVIEW = 'Mozilla/5.0 (Linux; Android 14; SM-A155F; wv) AppleWebKit/537.36 Version/4.0 Chrome/131 Mobile Safari/537.36';
const CHROME  = 'Mozilla/5.0 (Linux; Android 14; SM-A155F) AppleWebKit/537.36 Chrome/131 Mobile Safari/537.36';
const DESKTOP = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131 Safari/537.36';

type W = { Pi?: unknown; __TEC_PI_READY?: boolean; __TEC_PI_FOREIGN_SESSION?: boolean };
const w = window as unknown as W;
const loc = { href: '', pathname: '/app', search: '', origin: 'https://assets.test', replace: vi.fn() };
const browser = (ua: string) => vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(ua);

beforeEach(() => {
  vi.resetModules();
  replace.mockReset(); loc.replace.mockReset(); loc.href = ''; loc.search = ''; loc.pathname = '/app';
  Object.defineProperty(window, 'location', { configurable: true, value: loc });
  Object.defineProperty(document, 'cookie', { configurable: true, writable: true, value: '' });
  sessionStorage.clear(); localStorage.clear();
});
afterEach(() => {
  cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks();
  delete w.Pi; delete w.__TEC_PI_READY; delete w.__TEC_PI_FOREIGN_SESSION;
});

it('Pi Browser is told apart from an ordinary browser by its user agent', () => {
  expect([PI, WEBVIEW, CHROME, DESKTOP, ''].map(isPiBrowser)).toEqual([true, true, false, false, false]);
});

describe('/app without a session', () => {
  const open = async (ua: string, path = '/app') => {
    const { middleware } = await import('@/middleware');
    return middleware(new NextRequest(`https://assets.test${path}`, { headers: { 'user-agent': ua } })).headers.get('location');
  };
  it('opens as it is in Pi Browser', async () => {
    expect(await open(PI, '/app?q=2')).toBeNull();
    expect(await open(WEBVIEW)).toBeNull();
  });
  it('goes to the landing in any other browser, as before', async () => {
    expect(await open(CHROME)).toContain('redirect=%2Fapp');
    expect(await open('')).toContain('redirect=%2Fapp');
  });
  it('is the only page this opens', async () => {
    expect(await open(PI, '/settings')).toContain('redirect=%2Fsettings');
    expect(await open(PI, '/application')).toContain('redirect=');
  });
});

describe('the landing without a session', () => {
  const open = async (ua: string, search = '') => {
    browser(ua); loc.pathname = '/'; loc.search = search;
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({})));
    const { default: Home } = await import('@/app/page');
    render(<Home />);
  };
  it('goes on to /app in Pi Browser, not to the Hub', async () => {
    await open(PI, '?q=2');
    expect(replace).toHaveBeenCalledWith('/app');
    expect(loc.href).toBe('');
  });
  it('goes to the Hub in any other browser, as before', async () => {
    await open(CHROME);
    expect(replace).not.toHaveBeenCalled();
    expect(loc.href).toContain('/api/auth/sso?target=');
  });
  it('never loops with the middleware: sent here from /app, it goes to the Hub', async () => {
    await open(PI, '?redirect=%2Fapp');
    expect(replace).not.toHaveBeenCalled();
    expect(loc.href).toContain('/api/auth/sso?target=');
  });
});

describe('on open', () => {
  const setup = async (o: { ua?: string; session?: boolean; foreign?: boolean; pi?: () => Promise<unknown> } = {}) => {
    browser(o.ua ?? PI);
    const authenticate = vi.fn(o.pi ?? (async () => ({ accessToken: 'pi-token', user: { username: 'pioneer' } })));
    w.Pi = { authenticate }; w.__TEC_PI_READY = true;
    if (o.foreign) w.__TEC_PI_FOREIGN_SESSION = true;
    const server = vi.fn(async (url: string, _init?: RequestInit) => {
      if (url === '/api/auth/me') {
        return o.session
          ? Response.json({ authenticated: true, user: { username: 'pioneer' } })
          : Response.json({ authenticated: false }, { status: 401 });
      }
      return Response.json({ ssoToken: 'one-time' });
    });
    vi.stubGlobal('fetch', server);
    const { PiVisitSignIn } = await import('@/components/pi/PiVisitSignIn');
    await act(async () => { render(<PiVisitSignIn />); await new Promise((r) => setTimeout(r, 20)); });
    return { authenticate, logins: () => server.mock.calls.filter(([u]) => u === '/api/auth/pi-self-login') };
  };

  it('signs in with one Pi handshake and comes back to the same page', async () => {
    loc.search = '?q=2';
    const { authenticate, logins } = await setup();
    await waitFor(() => expect(loc.replace).toHaveBeenCalledExactlyOnceWith(
      '/api/auth/sso-callback?token=one-time&redirect=%2Fapp%3Fq%3D2'));
    expect(authenticate).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(logins()[0]?.[1]?.body))).toEqual({ accessToken: 'pi-token' });
  });
  it('leaves a visitor who has a session where they are', async () => {
    const { logins } = await setup({ session: true });
    expect(logins()).toHaveLength(0);
    expect(loc.replace).not.toHaveBeenCalled();
  });
  it('opens no session by itself in an ordinary browser', async () => {
    expect((await setup({ ua: CHROME })).logins()).toHaveLength(0);
  });
  it('does nothing in a session the Hub owns (ADR-007)', async () => {
    const { authenticate, logins } = await setup({ foreign: true });
    expect(authenticate).not.toHaveBeenCalled();
    expect(logins()).toHaveLength(0);
  });
  it('does not ask Pi a second time after a no', async () => {
    const { authenticate, logins } = await setup({ pi: async () => { throw new Error('closed'); } });
    expect(authenticate).toHaveBeenCalledTimes(1);
    expect(logins()).toHaveLength(0);
  });
  it('tries once: back here still without a session, it waits for a tap', async () => {
    sessionStorage.setItem('__tec_self_signin', String(Date.now()));
    expect((await setup()).logins()).toHaveLength(0);
    expect(loc.replace).not.toHaveBeenCalled();
  });
});

describe('the app screen, when Pi Browser hides the cookie from the page', () => {
  it('stays, and loads the assets', async () => {
    const server = vi.fn(async (url: string) => url === '/api/auth/me'
      ? Response.json({ authenticated: true, user: { username: 'pioneer' } }) : Response.json({ data: [{ id: 'a1' }] }));
    vi.stubGlobal('fetch', server);
    const { useAssetsPage } = await import('@/app/app/hooks/useAssetsPage');
    const { result } = renderHook(() => useAssetsPage());
    await waitFor(() => expect(result.current.assets).toEqual([{ id: 'a1' }]));
    expect(loc.href).toBe('');
  });
});

describe('a marketplace purchase', () => {
  it("goes through this app's own payment: Pi's token is sent with the approval", async () => {
    type Callbacks = { onReadyForServerApproval: (id: string) => Promise<void> };
    let cb: Callbacks | undefined;
    w.__TEC_PI_READY = true;
    w.Pi = { authenticate: async () => ({ accessToken: 'tap-token' }), createPayment: (_d: unknown, c: Callbacks) => { cb = c; } };
    const server = vi.fn(async (url: string, _init?: RequestInit) =>
      Response.json(url.endsWith('/marketplace/reserve') ? { price: 2 } : url.endsWith('/payment/create') ? { data: { payment: { id: 'pay-1' } } } : {}));
    vi.stubGlobal('fetch', server);
    const { useAssetsPage } = await import('@/app/app/hooks/useAssetsPage');
    const { result } = renderHook(() => useAssetsPage());
    await act(async () => { void result.current.handleBuy({ id: 'l1', title: 'x.pi', price: 2 } as never); await new Promise((r) => setTimeout(r, 20)); });
    await act(async () => { await cb?.onReadyForServerApproval('pi-1'); });
    const body = (path: string) => JSON.parse(String(server.mock.calls.find(([u]) => u === path)?.[1]?.body));
    expect(body('/api/bff/payment/create')).toMatchObject({ amount: 2, product_id: 'l1', source: 'assets' });
    expect(body('/api/bff/payment/approve')).toEqual({ payment_id: 'pay-1', pi_payment_id: 'pi-1', pi_access_token: 'tap-token' });
  });
});
