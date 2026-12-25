// Pi's access token from an authenticate answer, or null. It goes with the approve so
// the payment service can check (Pi /v2/me) that the Pioneer paying is the signed-in
// account (Tec-core-backend #589). Taken from THIS tap's handshake only; never stored.
import { PiRuntime } from '@/lib/pi/PiRuntime';
const accessTokenOf = (answer: unknown): string | null => {
  const t = (answer as { accessToken?: unknown } | null | undefined)?.accessToken;
  return typeof t === 'string' && t ? t : null;
};
const getCsrfToken = (): string =>
  typeof document === 'undefined' ? '' :
  document.cookie.match(/(?:^|;\s*)tec_csrf=([^;]*)/)?.[1] ?? '';

const getToken = (): string | null =>
  typeof document === 'undefined' ? null :
  document.cookie.match(/(?:^|;\s*)tec_access_token=([^;]*)/)?.[1] ?? null;

export interface PaymentResult {
  status:     'completed' | 'cancelled' | 'error';
  success:    boolean;
  paymentId?: string;
  txid?:      string;
  message?:   string;
}

export const createPaymentRecord = async (
  amount: number, productId: string, memo: string,
): Promise<string | null> => {
  try {
    const token = getToken();
    const res   = await fetch('/api/bff/payment/create', {
      method:      'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        'x-csrf-token': getCsrfToken(),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ amount, product_id: productId, memo, source: 'assets' }),
    });
    if (!res.ok) return null;
    const data = await res.json();
    return data?.data?.payment?.id ?? data?.id ?? null;
  } catch { return null; }
};

export const createU2APayment = async (
  amount:     number,
  memo:       string,
  metadata:   Record<string, unknown>,
  internalId: string,
): Promise<PaymentResult> => {
  return new Promise(async (resolve) => {
    if (!window.Pi) {
      resolve({ status: 'error', success: false, message: 'Pi SDK not ready' });
      return;
    }

    let settled  = false;
    let approved = false;
    let asking   = 0;   // approval requests with no answer yet; it counts only until one goes through
    let approval: ReturnType<typeof setTimeout> | undefined;
    const done = (result: PaymentResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(approval);
      resolve(result);
    };

    const timer = setTimeout(() => {
      // The wallet never opened. After several Pi apps in one Pi Browser session
      // Pi stops answering until the browser restarts (owner, 10 Nov 2026) —
      // say so, rather than "timed out", which tells the person nothing to do.
      done({ status: 'error', success: false, message: PI_WALLET_DID_NOT_OPEN });
    }, 90_000);

    const token   = getToken();
    const headers: Record<string, string> = { 'Content-Type': 'application/json', 'x-csrf-token': getCsrfToken() };
    if (token) headers['Authorization'] = `Bearer ${token}`;

    let piAccessToken: string | null = null;
    try {
      piAccessToken = accessTokenOf(await PiRuntime.authenticate(
        ['username', 'payments'],
        async (incomplete: unknown) => {
          const pid = (incomplete as { identifier?: string } | null)?.identifier;
          if (!pid) return;
          try {
            await fetch('/api/bff/payment/resolve-incomplete', {
              method: 'POST', credentials: 'include',
              headers, body: JSON.stringify({ pi_payment_id: pid }),
            });
          } catch {}
        },
      ));
    } catch (authErr) {
      done({
        status:  'error',
        success: false,
        message: 'Pi auth failed: ' + (authErr instanceof Error ? authErr.message : String(authErr)),
      });
      return;
    }
    if (settled) return;   // Pi answered after the wait was over: the wallet must not open behind the message

    try {
      PiRuntime.createPayment(
        { amount, memo, metadata: { ...metadata, internalId } },
        {
          onReadyForServerApproval: async (piPaymentId: string) => {
            // The visitor was already told this payment ended: without an approval it cannot go through.
            if (settled) return;
            // The wallet is open, so «it did not open» is over. How long the visitor takes in it is theirs.
            clearTimeout(timer);
            // Our own approval has a wait of its own. Pi may ask several times; it is one wait for all of them.
            approval ??= setTimeout(
              () => done({ status: 'error', success: false, message: APPROVAL_TOO_SLOW }), APPROVAL_WAIT_MS);
            // One that fails ends the payment only when none has gone through and none is still on its way.
            const failed = (message: string) => {
              if (!approved && asking === 0) done({ status: 'error', success: false, message });
            };
            asking += 1;
            try {
              const res = await fetch('/api/bff/payment/approve', {
                method: 'POST', credentials: 'include', headers,
                body: JSON.stringify({
                  payment_id: internalId, pi_payment_id: piPaymentId,
                  ...(piAccessToken ? { pi_access_token: piAccessToken } : {}),
                }),
              });
              if (res.ok) { approved = true; clearTimeout(approval); return; }
              const err = await res.json().catch(() => ({}));
              asking -= 1;
              failed((err as any)?.error?.message ?? 'Approve failed');
            } catch (err) {
              asking -= 1;
              failed(String(err));
            }
          },
          onReadyForServerCompletion: async (piPaymentId: string, txid: string) => {
            try {
              const res  = await fetch('/api/bff/payment/complete', {
                method: 'POST', credentials: 'include', headers,
                body: JSON.stringify({ payment_id: internalId, transaction_id: txid, pi_payment_id: piPaymentId }),
              });
              const data = await res.json().catch(() => ({}));
              done(res.ok
                ? { status: 'completed', success: true, paymentId: internalId, txid }
                : { status: 'error', success: false, message: (data as any)?.error?.message ?? 'Complete failed' });
            } catch (err) {
              done({ status: 'error', success: false, message: String(err) });
            }
          },
          onCancel: () => done({ status: 'cancelled', success: false }),
          // The SDK is not guaranteed to hand back a real Error — reading
          // `.message` off `undefined` would throw INSIDE the callback, where
          // nothing catches it, and the payment would hang to the timeout with
          // no message at all.
          onError:  (err?: unknown) => done({
            status: 'error', success: false,
            message: err instanceof Error ? err.message : (err ? String(err) : 'Pi reported an error with no detail.'),
          }),
        },
      );
    } catch (err) {
      done({ status: 'error', success: false, message: String(err) });
    }
  });
};

/** Longer than the server's own limit on the gateway (lib/gateway-fetch.ts), so its answer comes first. */
export const APPROVAL_WAIT_MS = 45_000;

/** The approval may still have reached the server, so this never says that nothing was paid or to pay again at once. */
export const APPROVAL_TOO_SLOW =
  'The payment could not be approved in time. Close the Pi payment screen, and check your assets before you try again.';

/** Shown when Pi never opened the wallet. The one fix a person can do: restart Pi Browser. */
export const PI_WALLET_DID_NOT_OPEN =
  'The Pi wallet did not open. Close Pi Browser completely, open it again, and try once more.';
