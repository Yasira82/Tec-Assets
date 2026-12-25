'use client';

import { WalletData }     from '../types';
import { useTranslation } from '@/lib/i18n';

/**
 * The person's TEC balance: what TEC owes them from sales, not their Pi wallet. A balance
 * that could not be read says so — never 0, and never the dash of one still loading.
 */
export function BalanceTile({ wallet, failed, hidden, background = 'rgba(255,255,255,0.04)' }: {
  wallet:      WalletData | null;
  failed:      boolean;
  hidden:      boolean;
  background?: string;
}) {
  const { t } = useTranslation();
  const value = hidden ? '****'
    : failed ? t.assets.balanceUnavailable
    : wallet ? `${Number(wallet.balance).toFixed(2)} π`
    : '—';

  return (
    <div style={{ background, borderRadius: 12, padding: '10px 12px' }}>
      <div style={{ fontSize: 10, color: '#4a4a5a', marginBottom: 4 }}><bdi>{t.assets.tecBalance}</bdi></div>
      <div style={{ fontSize: failed && !hidden ? 12 : 14, fontWeight: 700, color: failed && !hidden ? '#f87171' : '#fff' }}>{value}</div>
    </div>
  );
}
