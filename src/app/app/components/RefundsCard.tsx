'use client';

import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from '@/lib/i18n';

// π this person paid here for something they did not get (MEA-NEXT-198). They say where to
// send it; TEC sends it by hand; "sent" is shown only with the transfer the chain confirmed.

export interface AssetRefund {
  id: string; title: string; amount: string; status: 'DUE' | 'REFUNDED' | 'CLOSED';
  refund_address: string | null; refund_tx_id: string | null; close_note: string | null;
}
const csrf = (): string => document.cookie.match(/(?:^|;\s*)tec_csrf=([^;]*)/)?.[1] ?? '';
const pi   = (v: string): string => `${Number(v).toLocaleString('en-US', { maximumFractionDigits: 8 })}π`;
const explorer = (tx: string): string => `https://blockexplorer.minepi.com/mainnet/transactions/${encodeURIComponent(tx)}`;
const small = { fontSize: 12, color: '#a0a0b0', lineHeight: 1.55, margin: '0 0 8px' } as const;

export function RefundsCard() {
  const { t, dir } = useTranslation();
  const [rows, setRows] = useState<AssetRefund[]>([]);
  const load = useCallback(() => {
    fetch('/api/bff/marketplace/refunds', { credentials: 'include', cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { refunds?: AssetRefund[] } | null) => { if (Array.isArray(d?.refunds)) setRows(d.refunds); })
      .catch(() => { /* the purchases below still work */ });
  }, []);
  useEffect(() => { load(); }, [load]);
  if (!rows.length) return null;
  return (
    <section dir={dir} aria-label={t.refunds.title} style={{ textAlign: 'start' }}>
      <div style={{ fontSize: 12, fontWeight: 700, color: '#FBBF24', marginBottom: 8 }}>{t.refunds.title}</div>
      {rows.map((r) => <Refund key={r.id} r={r} onDone={load} />)}
    </section>
  );
}

function Refund({ r, onDone }: { r: AssetRefund; onDone: () => void }) {
  const { t } = useTranslation();
  const [wallet, setWallet] = useState('');
  const [busy,   setBusy]   = useState(false);
  const [error,  setError]  = useState('');
  const save = async () => {
    if (busy) return;
    setBusy(true); setError('');
    try {
      const res = await fetch('/api/bff/marketplace/refunds', {
        method: 'PUT', credentials: 'include', headers: { 'Content-Type': 'application/json', 'x-csrf-token': csrf() },
        body: JSON.stringify({ id: r.id, wallet_address: wallet.trim() }),
      });
      if (res.ok) { onDone(); return; }
      setError(((await res.json().catch(() => null)) as { message?: string } | null)?.message || t.refunds.failed);
    } catch { setError(t.refunds.failed); } finally { setBusy(false); }
  };
  return (
    <div style={{ background: '#0B1020', border: '1px solid rgba(251,191,36,0.3)', borderRadius: 16, padding: 14, marginBottom: 10 }}>
      <div style={{ display: 'flex', gap: 8, marginBottom: 6 }}>
        <strong dir="auto" style={{ flex: 1, fontSize: 13, color: '#fff', overflowWrap: 'anywhere' }}>{r.title || t.refunds.noTitle}</strong>
        <bdi dir="ltr" style={{ fontSize: 16, fontWeight: 800, color: '#FBBF24' }}>{pi(r.amount)}</bdi>
      </div>
      {r.status === 'REFUNDED' && (
        <p style={{ ...small, color: '#22C55E', margin: 0 }}>
          ✓ {t.refunds.sent}{' '}
          {r.refund_tx_id && <a href={explorer(r.refund_tx_id)} target="_blank" rel="noopener noreferrer" style={{ color: '#FBBF24' }}>{t.refunds.see}</a>}
        </p>
      )}
      {r.status === 'CLOSED' && <p style={{ ...small, margin: 0 }}>{t.refunds.closed} <bdi dir="auto">{r.close_note}</bdi></p>}
      {r.status === 'DUE' && r.refund_address && (
        <p style={{ ...small, margin: 0 }}>{t.refunds.waiting} <bdi dir="ltr" style={{ fontFamily: 'monospace', overflowWrap: 'anywhere' }}>{r.refund_address}</bdi></p>
      )}
      {r.status === 'DUE' && !r.refund_address && (
        <>
          <p style={small}>{t.refunds.why}</p>
          <input value={wallet} onChange={(e) => setWallet(e.target.value)} dir="ltr" aria-label={t.refunds.wallet} placeholder="G…" autoCapitalize="characters" autoCorrect="off" spellCheck={false}
            style={{ width: '100%', boxSizing: 'border-box', padding: '10px 12px', borderRadius: 10, background: '#050816', border: '1px solid #ffffff1a', color: '#fff', fontSize: 13, fontFamily: 'monospace', marginBottom: 8 }} />
          <p style={small}>{t.refunds.once}</p>
          {error && <div role="alert" dir="auto" style={{ color: '#EF4444', fontSize: 12, marginBottom: 8 }}>{error}</div>}
          <button onClick={() => void save()} disabled={busy || !wallet.trim()}
            style={{ width: '100%', minHeight: 42, borderRadius: 10, border: 'none', background: 'linear-gradient(135deg,#FBBF24,#F59E0B)', color: '#0a0800', fontWeight: 700, cursor: 'pointer', opacity: busy || !wallet.trim() ? 0.5 : 1 }}>
            {busy ? t.refunds.checking : t.refunds.save}
          </button>
        </>
      )}
    </div>
  );
}
