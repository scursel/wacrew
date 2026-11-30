import { NextResponse } from 'next/server';
import {
  lerAssentosSalvos,
  lerLayoutSalvoOuFixture,
  normalizarTemaEscritorio,
  resetarLayoutEscritorio,
  salvarLayoutEscritorio,
} from '@/lib/escritorio-layout-tema';

export const runtime = 'nodejs';

export async function GET(req: Request) {
  try {
    const tema = normalizarTemaEscritorio(new URL(req.url).searchParams.get('tema'));
    const [layout, seats] = await Promise.all([lerLayoutSalvoOuFixture(tema), lerAssentosSalvos(tema)]);
    return NextResponse.json({ layout, seats, tema });
  } catch (err) {
    return NextResponse.json(
      { error: (err as Error).message || 'Falha ao carregar layout do escritorio' },
      { status: 500 },
    );
  }
}

export async function POST(req: Request) {
  try {
    const url = new URL(req.url);
    const body = (await req.json()) as {
      tema?: string;
      layout?: unknown;
      seats?: Record<string, unknown>;
      reset?: boolean;
    };

    if (body.layout != null && body.tema == null && url.searchParams.get('tema') == null) {
      return NextResponse.json({ error: 'tema é obrigatório ao salvar layout' }, { status: 400 });
    }

    const tema = normalizarTemaEscritorio(body.tema ?? url.searchParams.get('tema'));

    if (body.reset) {
      const layout = await resetarLayoutEscritorio(tema);
      return NextResponse.json({ ok: true, layout, tema });
    }

    await salvarLayoutEscritorio(tema, body);
    return NextResponse.json({ ok: true, tema });
  } catch (err) {
    return NextResponse.json(
      { error: (err as Error).message || 'Falha ao salvar layout do escritorio' },
      { status: 400 },
    );
  }
}