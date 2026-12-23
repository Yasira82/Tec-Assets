import { NextResponse } from 'next/server';
import { gatewayFetch } from '@/lib/gateway-fetch';

export async function GET() {
  // NEW-A: server-only — never NEXT_PUBLIC_* (would leak the URL to the client).
  const gatewayUrl = process.env.API_GATEWAY_URL;

  if (!gatewayUrl) {
    return NextResponse.json({ online: false, error: 'not configured' });
  }

  try {
    const res = await gatewayFetch(`${gatewayUrl}/health`, {
      signal: AbortSignal.timeout(5000),
    });

    if (!res.ok) {
      return NextResponse.json({ online: false, error: `status ${res.status}` });
    }

    const data = await res.json();
    return NextResponse.json({ online: true, ...data });
  } catch (err) {
    return NextResponse.json({
      online: false,
      error:  err instanceof Error ? err.message : 'Failed to reach gateway',
    });
  }
}
