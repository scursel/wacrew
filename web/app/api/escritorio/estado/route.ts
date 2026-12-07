import { NextResponse } from 'next/server';
import { carregarEstadoEscritorio } from '@/lib/escritorio-estado';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    const forceFresh = url.searchParams.get('fresh') === '1';
    const estado = await carregarEstadoEscritorio(forceFresh);
    return NextResponse.json(estado);
  } catch (err) {
    return NextResponse.json(
      { error: (err as Error).message || 'Falha ao carregar estado do escritorio' },
      { status: 500 },
    );
  }
}
