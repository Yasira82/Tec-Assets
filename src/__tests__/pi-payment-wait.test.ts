/**
 * The 90 second wait covers one thing: the Pi wallet did not open.
 *
 * It used to keep running with the wallet open. Someone who took longer than that was told the wallet had not opened and
 * to try again, while the payment on their screen could still go through.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createU2APayment, PI_WALLET_DID_NOT_OPEN, APPROVAL_TOO_SLOW, APPROVAL_WAIT_MS } from '../lib/pi-payment';

type Callbacks = {
  onReadyForServerApproval: (id: string) => Promise<void>;
  onReadyForServerCompletion: (id: string, txid: string) => Promise<void>;
  onCancel: () => void;
};
const w = window as unknown as { Pi?: unknown };
let cb: Callbacks;
let server: ReturnType<typeof vi.fn>;
const asked = (path: string) => server.mock.calls.filter(([url]) => url === `/api/bff/payment/${path}`).length;

beforeEach(() => {
  vi.useFakeTimers();
  sessionStorage.clear();
  localStorage.clear();
  server = vi.fn(async () => Response.json({ success: true }));
  vi.stubGlobal('fetch', server);
  w.Pi = { init: vi.fn(), authenticate: vi.fn(async () => ({ accessToken: 'pi-token' })), createPayment: (_d: unknown, c: Callbacks) => { cb = c; } };
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); delete w.Pi; });

const start = async () => {
  const done = vi.fn();
  void createU2APayment(10, 'NFT mint', {}, 'pay-1').then(done);
  await vi.advanceTimersByTimeAsync(0);
  return done;
};

describe('the 90 second wait', () => {
  it('stops once the wallet is open: a slow payer is never told to try again, and the payment completes', async () => {
    const done = await start();
    await cb.onReadyForServerApproval('pi-1');
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(done).not.toHaveBeenCalled();
    await cb.onReadyForServerCompletion('pi-1', 'tx-1');
    await vi.advanceTimersByTimeAsync(0);
    expect(done).toHaveBeenCalledExactlyOnceWith({ status: 'completed', success: true, paymentId: 'pay-1', txid: 'tx-1' });
  });
  it('a wallet that is closed still ends the payment', async () => {
    const done = await start();
    await cb.onReadyForServerApproval('pi-1');
    cb.onCancel();
    await vi.advanceTimersByTimeAsync(0);
    expect(done).toHaveBeenCalledWith({ status: 'cancelled', success: false });
  });
  it('still says so when the wallet never opened', async () => {
    const done = await start();
    await vi.advanceTimersByTimeAsync(90_000);
    expect(done).toHaveBeenCalledWith({ status: 'error', success: false, message: PI_WALLET_DID_NOT_OPEN });
  });
  it('a wallet that opens after that message is not approved, so it cannot take a payment', async () => {
    await start();
    await vi.advanceTimersByTimeAsync(90_000);
    await cb.onReadyForServerApproval('pi-1');
    expect(asked('approve')).toBe(0);
  });
  it('a sign-in Pi answers after that message opens no wallet', async () => {
    let answer: (v: unknown) => void = () => undefined;
    const createPayment = vi.fn();
    w.Pi = { init: vi.fn(), authenticate: () => new Promise((r) => { answer = r; }), createPayment };
    const done = await start();
    await vi.advanceTimersByTimeAsync(90_000);
    expect(done).toHaveBeenCalledTimes(1);
    answer({ accessToken: 'late' });
    await vi.advanceTimersByTimeAsync(0);
    expect(createPayment).not.toHaveBeenCalled();
  });
  it('Pi asking twice for the same approval still reaches the server while the payment runs', async () => {
    await start();
    await cb.onReadyForServerApproval('pi-1');
    await cb.onReadyForServerApproval('pi-1');
    expect(asked('approve')).toBe(2);
  });
});

describe('the wait for our own approval', () => {
  const never = () => new Promise<Response>(() => undefined);
  const refused = async () => Response.json({ error: { message: 'conflict' } }, { status: 409 });

  it('ends when the approval request never comes back, and does not blame the wallet', async () => {
    server.mockImplementation(never);
    const done = await start();
    void cb.onReadyForServerApproval('pi-1');
    await vi.advanceTimersByTimeAsync(APPROVAL_WAIT_MS - 1);
    expect(done).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(done).toHaveBeenCalledExactlyOnceWith({ status: 'error', success: false, message: APPROVAL_TOO_SLOW });
    expect(APPROVAL_TOO_SLOW).not.toBe(PI_WALLET_DID_NOT_OPEN);
  });
  it('is one wait: Pi asking again does not start it over', async () => {
    server.mockImplementation(never);
    const done = await start();
    void cb.onReadyForServerApproval('pi-1');
    await vi.advanceTimersByTimeAsync(APPROVAL_WAIT_MS - 1);
    void cb.onReadyForServerApproval('pi-1');
    await vi.advanceTimersByTimeAsync(1);
    expect(done).toHaveBeenCalledTimes(1);
  });
  it('is over when the second request gets through, even if the first never does', async () => {
    server.mockImplementationOnce(never);
    const done = await start();
    void cb.onReadyForServerApproval('pi-1');
    await cb.onReadyForServerApproval('pi-1');
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(done).not.toHaveBeenCalled();
  });
  it('a refused repeat never ends a payment that is already approved', async () => {
    const done = await start();
    await cb.onReadyForServerApproval('pi-1');
    server.mockImplementationOnce(refused);
    await cb.onReadyForServerApproval('pi-1');
    server.mockImplementationOnce(async () => { throw new Error('offline'); });
    await cb.onReadyForServerApproval('pi-1');
    await vi.advanceTimersByTimeAsync(0);
    expect(done).not.toHaveBeenCalled();
  });
  it('a refused first approval still ends it', async () => {
    server.mockImplementation(refused);
    const done = await start();
    await cb.onReadyForServerApproval('pi-1');
    await vi.advanceTimersByTimeAsync(0);
    expect(done).toHaveBeenCalledWith({ status: 'error', success: false, message: 'conflict' });
  });
  it('a payment that went through after all is still reported to the server', async () => {
    server.mockImplementationOnce(never);
    await start();
    void cb.onReadyForServerApproval('pi-1');
    await vi.advanceTimersByTimeAsync(APPROVAL_WAIT_MS);
    await cb.onReadyForServerCompletion('pi-1', 'tx-1');
    expect(asked('complete')).toBe(1);
  });
});
