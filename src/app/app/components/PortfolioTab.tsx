'use client';

import { Asset, WalletData } from '../types';
import { goToTEC }           from '@/lib/tec-navigation';
import { useTranslation }    from '@/lib/i18n';
import { BalanceTile }       from './BalanceTile';

export function PortfolioTab({
  assets, wallet, walletFailed, showValues, hideBalance,
}: {
  assets:      Asset[];
  wallet:      WalletData | null;
  walletFailed: boolean;
  showValues:  boolean;
  hideBalance: boolean;
}) {
  const { t }       = useTranslation();
  const totalValue  = assets.reduce((sum, a) => sum + Number(a.value ?? 0), 0);
  const fmt = (v: string) => hideBalance ? '****' : v;

  const breakdown = [
    { label: '🌐 Domains',       type: 'domain'        },
    { label: '🎨 NFTs',          type: 'nft'           },
    { label: '🪙 Tokens',        type: 'token'         },
    { label: '🏆 Badges',        type: 'badge'         },
    { label: '💎 Digital Assets', type: 'digital_asset' },
  ].map(item => ({
    ...item,
    count: assets.filter(a => a.asset_type === item.type).length,
  })).filter(item => item.count > 0);

  return (
    <div style={{ padding: '16px 16px 0', display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{
        borderRadius: 20, padding: '20px',
        background: 'linear-gradient(135deg,#1a1208,#0B1020)',
        border: '1px solid #FBBF2420',
      }}>
        <div style={{ fontSize: 10, color: '#6b6b7a', letterSpacing: 3, marginBottom: 8 }}>
          {t.assets.totalPortfolio}
        </div>
        <div style={{ fontSize: 32, fontWeight: 900, color: '#FBBF24', marginBottom: 16 }}>
          {fmt(`${totalValue.toFixed(2)} π`)}
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
          <BalanceTile wallet={wallet} failed={walletFailed} hidden={hideBalance} background="#ffffff05" />
          {[
            { label: 'Assets Value', value: showValues ? fmt(`${totalValue.toFixed(2)} π`) : '****' },
          ].map(s => (
            <div key={s.label} style={{ background: '#ffffff05', borderRadius: 12, padding: '12px' }}>
              <div style={{ fontSize: 10, color: '#4a4a5a', marginBottom: 4 }}>{s.label}</div>
              <div style={{ fontSize: 14, fontWeight: 700, color: '#fff' }}>{s.value}</div>
            </div>
          ))}
        </div>
        <div dir="auto" style={{ fontSize: 10, color: '#6b6b7a', marginTop: 10, lineHeight: 1.5 }}>{t.assets.balanceNote}</div>
      </div>

      {breakdown.length > 0 && (
        <div style={{ borderRadius: 20, padding: '20px', background: '#0B1020', border: '1px solid #ffffff08' }}>
          <div style={{ fontSize: 11, color: '#6b6b7a', letterSpacing: 2, marginBottom: 12 }}>
            ASSET BREAKDOWN
          </div>
          {breakdown.map(item => (
            <div key={item.label} style={{
              display: 'flex', justifyContent: 'space-between', alignItems: 'center',
              padding: '10px 0', borderBottom: '1px solid #ffffff05',
            }}>
              <span style={{ fontSize: 13, color: '#fff' }}>{item.label}</span>
              <span style={{ fontSize: 13, fontWeight: 700, color: '#FBBF24' }}>{item.count}</span>
            </div>
          ))}
        </div>
      )}

      <button onClick={() => goToTEC('DASHBOARD')} style={{
        padding: '14px', borderRadius: 16,
        background: 'linear-gradient(135deg,#FBBF24,#F59E0B)',
        border: 'none', color: '#0a0800',
        fontSize: 14, fontWeight: 700, cursor: 'pointer',
      }}>
        🔷 View Full Dashboard
      </button>
    </div>
  );
}
