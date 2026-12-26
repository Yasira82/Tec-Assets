'use client';

import { useEffect, useState, useCallback } from 'react';
import { useRouter }                        from 'next/navigation';
import { usePiAuth }                        from '@/lib-client/hooks/usePiAuth';
import { useSettings }                      from '@/lib/hooks/useSettings';
import { followUntilSettled, PENDING_MESSAGE } from '@/lib/purchase-followup';
import { Asset, Listing, WalletData, MainTab, Purchase } from '../types';
import { handleBuy as hubHandleBuy } from '@yasser172/tec-ui/payment';
// This app's own payment, like its other three buttons: the package's copy still tells a slow payer that the payment
// timed out, and sends no Pi token with the approval.
import { freeListing, holdListing } from '@/lib-client/reserve-listing';
import { createPaymentRecord, createU2APayment } from '@/lib/pi-payment';

const ASSETS_URL = process.env.NEXT_PUBLIC_ASSETS_URL ?? 'https://assets.tecosystem.app';

export const getCsrfToken = (): string => {
  if (typeof document === 'undefined') return '';
  return document.cookie.split('; ')
    .find(r => r.startsWith('tec_csrf='))?.split('=')?.[1] ?? '';
};

export const getTokenFromCookie = (): string | null => {
  if (typeof document === 'undefined') return null;
  const match = document.cookie.split('; ').find(r => r.startsWith('tec_access_token='));
  return match ? match.split('=')[1] : null;
};

export function useAssetsPage() {
  const { user, isAuthenticated, isLoading } = usePiAuth();
  const { settings, loaded }                 = useSettings();
  const router                               = useRouter();

  const [wallet,            setWallet]            = useState<WalletData | null>(null);
  const [walletFailed,      setWalletFailed]      = useState(false);
  const [assets,            setAssets]            = useState<Asset[]>([]);
  const [listings,          setListings]          = useState<Listing[]>([]);
  const [purchases,         setPurchases]         = useState<Purchase[]>([]);
  const [activeTab,         setActiveTab]         = useState<MainTab>('assets');
  const [assetFilter,       setAssetFilter]       = useState<'all' | 'domains' | 'nfts'>('all');
  const [dataLoading,       setDataLoading]       = useState(true);
  const [listingAsset,      setListingAsset]      = useState<Asset | null>(null);
  const [editingListing,    setEditingListing]    = useState<Listing | null>(null);
  const [cancellingListing, setCancellingListing] = useState<Listing | null>(null);
  const [cancelLoading,     setCancelLoading]     = useState(false);
  const [mintingNFT,        setMintingNFT]        = useState(false);
  const [toast,   setToast]   = useState<{ msg: string; type: 'success' | 'error' } | null>(null);
  const [piReady, setPiReady] = useState(false);

  const showToast = useCallback((msg: string, type: 'success' | 'error' = 'success') => {
    setToast({ msg, type });
    setTimeout(() => setToast(null), 3500);
  }, []);

  // ── Pi SDK ready ──────────────────────────────────────────
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if ((window as any).__TEC_PI_READY) { setPiReady(true); return; }
    const h = () => setPiReady(true);
    window.addEventListener('tec-pi-ready', h, { once: true });
    return () => window.removeEventListener('tec-pi-ready', h);
  }, []);

  // ── Default tab from settings ─────────────────────────────
  useEffect(() => {
    if (!loaded) return;
    if (settings.defaultTab === 'domains') { setActiveTab('assets'); setAssetFilter('domains'); }
    else if (settings.defaultTab === 'nfts') { setActiveTab('assets'); setAssetFilter('nfts'); }
  }, [loaded, settings.defaultTab]);

  // ── Data fetching ─────────────────────────────────────────
  const fetchListings = useCallback(async () => {
    try {
      const res = await fetch('/api/bff/marketplace', { credentials: 'include', cache: 'no-store' });
      if (res.ok) { const d = await res.json(); setListings(d?.listings ?? []); }
    } catch { /* silent */ }
  }, []);

  const fetchPurchases = useCallback(async () => {
    try {
      const res = await fetch('/api/bff/marketplace/purchases', { credentials: 'include', cache: 'no-store' });
      if (res.ok) { const d = await res.json(); setPurchases(d?.purchases ?? []); }
    } catch { /* silent */ }
  }, []);

  const fetchData = useCallback(async () => {
    setDataLoading(true);
    try {
      // Each source fails on its own. A balance that could not be read is said to be
      // unavailable, and the last one is not kept in its place.
      const [walletData, assetsRes] = await Promise.all([
        fetch('/api/bff/wallet/balance', { credentials: 'include', cache: 'no-store' })
          .then(async r => (r.ok ? (await r.json()) as WalletData : null))
          .catch(() => null),
        fetch('/api/bff/assets/list',    { credentials: 'include', cache: 'no-store' })
          .catch(() => null),
      ]);
      setWallet(walletData);
      setWalletFailed(walletData === null);
      if (assetsRes?.ok) { const d = await assetsRes.json(); setAssets(d?.data ?? []); }
    } catch { /* silent */ }
    finally { setDataLoading(false); }
  }, []);

  // ── Payment success handler ───────────────────────────────
  useEffect(() => {
    if (isLoading) return;
    // No hop to the Hub from here: SignInGate shows this screen only to a visitor with a session. Pi Browser can hide
    // the cookie from the page, and the hop then took a signed-in visitor away.

    const params        = new URLSearchParams(window.location.search);
    const paymentStatus = params.get('payment_status');
    if (paymentStatus !== 'success') return;

    const txid      = params.get('txid')       ?? '';
    const paymentId = params.get('payment_id') ?? '';
    const productId = params.get('product_id') ?? '';

    // Each follow-up is answered from the payment's own event (lib/purchase-followup):
    // delivered, pending — the asset-service delivers it from payment.completed.v1
    // shortly, whether or not this call succeeds — or refused, which is a refund.
    const post = (url: string, body: unknown) => fetch(url, {
      method:      'POST',
      credentials: 'include',
      headers:     { 'Content-Type': 'application/json', 'x-csrf-token': getCsrfToken() },
      body:        JSON.stringify(body),
    });
    // Ask again while the answer is 202 (paid, not confirmed yet), THEN refresh —
    // a single refresh on the 202 showed the list without what was just bought.
    const settle = async (send: () => Promise<Response>, doneMessage: string, refresh: () => void) => {
      const f = await followUntilSettled(send);
      if (f.state === 'done') { showToast(doneMessage); refresh(); return; }
      if (f.state === 'rejected' || f.state === 'failed') { showToast(f.message, 'error'); refresh(); return; }
      showToast(PENDING_MESSAGE);
      refresh();
      setTimeout(refresh, 8000);
    };

    if (productId.startsWith('domain-nft:')) {
      const assetId = productId.split(':')[1] ?? '';
      setActiveTab('assets');
      void settle(() => post('/api/bff/assets/mint-as-nft', { asset_id: assetId, transactionId: paymentId }),
        'Domain minted as NFT! 🎨', fetchData);
    } else if (productId.startsWith('nft:')) {
      setActiveTab('assets');
      // The NFT's name and image travel inside the payment's own product id; the
      // asset-service reads them from there. What is sent here only files the upload in storage.
      let meta: { n?: string; k?: string; m?: string } = {};
      try { meta = JSON.parse(atob(productId.slice(4))); } catch { /* the payment still carries it */ }
      void settle(() => post('/api/bff/nft/register', { paymentId, name: meta.n, key: meta.k, mimeType: meta.m }),
        'NFT Minted! 🎨', fetchData);
    } else if (productId && paymentId) {
      setActiveTab('purchases');
      const refresh = () => { fetchPurchases(); fetchData(); };
      void settle(() => post('/api/bff/marketplace/buy', { listing_id: productId, payment_id: paymentId, txid }),
        'Purchase successful! 🎉', refresh);
    }
    window.history.replaceState({}, '', '/app');
  }, [isLoading, isAuthenticated, showToast, fetchPurchases, fetchData]);

  // ── Handlers ──────────────────────────────────────────────
  const handleBuy = useCallback(async (listing: Listing) => {
    // Held for this buyer first, whichever wallet opens: an item exists once, and π cannot be un-sent.
    const held = await holdListing(listing.id);
    if ('refused' in held) { showToast(held.refused, 'error'); fetchListings(); return; }
    if (held.price !== listing.price) {
      // The seller changed it after this list was read. They agree to the new price, or they do not pay.
      freeListing(listing.id);
      fetchListings();
      showToast(`The price is now ${held.price}π. Look again before you buy.`, 'error');
      return;
    }

  if ((window as any).__TEC_PI_FOREIGN_SESSION || !(window as any).__TEC_PI_READY) {
    hubHandleBuy({
      amount:    held.price,
      memo:      `Buy ${listing.title} — TEC Assets`,
      productId: listing.id,
      returnUrl: `${ASSETS_URL}/app`,
      source:    'assets',
    });
    return;
  }

  try {
    const internalId = await createPaymentRecord(
      held.price,
      listing.id,
      `Buy ${listing.title} — TEC Assets`,
    );
    if (!internalId) { freeListing(listing.id); showToast('Payment init failed — try again', 'error'); return; }

    const result = await createU2APayment(
      held.price,
      `Buy ${listing.title} — TEC Assets`,
      { source: 'assets', listing_id: listing.id },
      internalId,
    );

    if (result.success) {
      setActiveTab('purchases');
      const refresh = () => { fetchData(); fetchListings(); fetchPurchases(); };
      const buy = () => fetch('/api/bff/marketplace/buy', {
        method:      'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'x-csrf-token': getCsrfToken(),
        },
        body: JSON.stringify({
          listing_id: listing.id,
          payment_id: result.paymentId,
          txid:       result.txid,
        }),
      });
      // Not lost on a 202 or a network blip: the asset-service delivers the purchase
      // from the payment's own payment.completed.v1 — this asks again until it has,
      // then refreshes, so the new asset is on screen without reopening the app.
      const f = await followUntilSettled(buy);
      if (f.state === 'done')          showToast('Purchase successful! 🎉');
      else if (f.state === 'rejected' || f.state === 'failed') showToast(f.message, 'error');
      else { showToast(PENDING_MESSAGE); setTimeout(refresh, 8000); }
      refresh();

    } else if (result.status === 'cancelled') {
      // Only here: after an error the π may still have gone, so the hold is left to run out.
      freeListing(listing.id);
      showToast('Purchase cancelled', 'error');
    } else {
      showToast(`Purchase failed: ${result.message ?? 'unknown'}`, 'error');
    }
  } catch {
    showToast('Payment error — try again', 'error');
  }
}, [showToast, fetchData, fetchListings, fetchPurchases, setActiveTab]);

  const handleCancelConfirm = useCallback(async () => {
    if (!cancellingListing) return;
    setCancelLoading(true);
    try {
      const res = await fetch('/api/bff/marketplace/cancel', {
        method:  'PATCH',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', 'x-csrf-token': getCsrfToken() },
        body:    JSON.stringify({ listingId: cancellingListing.id }),
      });
      if (res.ok) { fetchListings(); fetchData(); return; }
      const d = await res.json().catch(() => null) as { message?: unknown } | null;
      showToast(res.status === 409 && typeof d?.message === 'string' ? d.message : 'Not cancelled. Try again.', 'error');
    } catch { showToast('Not cancelled. Try again.', 'error'); }
    finally { setCancelLoading(false); setCancellingListing(null); }
  }, [cancellingListing, fetchListings, fetchData, showToast]);

  const handleCancelFromAssets = useCallback((listingId: string) => {
    setCancellingListing({
      id: listingId, asset_id: '', seller_id: '', price: 0,
      currency: 'PI', status: 'ACTIVE', title: 'this listing',
      description: '', category: '', created_at: '',
    });
  }, []);

  // ── Init fetches ──────────────────────────────────────────
  useEffect(() => { fetchData(); },      [fetchData]);
  useEffect(() => { fetchListings(); },  [fetchListings]);
  useEffect(() => { fetchPurchases(); }, [fetchPurchases]);

  return {
    // auth
    user, isAuthenticated, isLoading, router,
    // data
    wallet, walletFailed, assets, listings, purchases,
    // ui state
    activeTab, setActiveTab,
    assetFilter, setAssetFilter,
    dataLoading,
    listingAsset, setListingAsset,
    editingListing, setEditingListing,
    cancellingListing, setCancellingListing,
    cancelLoading,
    mintingNFT, setMintingNFT,
    toast, piReady,
    settings,
    // handlers
    showToast,
    fetchData, fetchListings, fetchPurchases,
    handleBuy,
    handleCancelConfirm,
    handleCancelFromAssets,
  };
            }
