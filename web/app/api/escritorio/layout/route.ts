import { NextResponse } from 'next/server';
import {
  lerLayoutSalvoOuFixture,
  resetarLayoutEscritorio,
  salvarLayoutEscritorio,
} from '@/lib/escritorio-layout-tema';

export const runtime = 'nodejs';

export async function GET() {
  try {
    const layout = await lerLayoutSalvoOuFixture('autocenter');
    return NextResponse.json({ layout, seats: {}, tema: 'autocenter' });
  } catch (err) {
    return NextResponse.json(
      { error: (err as Error).message || 'Falha ao carregar layout do escritorio' },
      { status: 500 },
    );
  }
}

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as {
      layout?: unknown;
      reset?: boolean;
    };

    if (body.reset) {
      const layout = await resetarLayoutEscritorio('autocenter');
      return NextResponse.json({ ok: true, layout, tema: 'autocenter' });
    }

    await salvarLayoutEscritorio('autocenter', body);
    return NextResponse.json({ ok: true, tema: 'autocenter' });
  } catch (err) {
    return NextResponse.json(
      { error: (err as Error).message || 'Falha ao salvar layout do escritorio' },
      { status: 400 },
    );
  }
}
