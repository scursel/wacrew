import { NextResponse } from 'next/server';
import {
  carregarEstadoEscritorio,
  lerConfigAssentos,
  salvarConfigAssentos,
  type ContatoCustomConfig,
} from '@/lib/escritorio-estado';
import { quemNoPainel } from '@/lib/equipe/quem';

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

type AcaoEstado = 'vincular_contato' | 'remover_contato' | 'ocupar_mesa' | 'liberar_mesa';
const ACOES: readonly AcaoEstado[] = ['vincular_contato', 'remover_contato', 'ocupar_mesa', 'liberar_mesa'];

interface EstadoPostBody {
  slug?: unknown;
  acao?: unknown;
  contato?: { nome?: unknown; papel?: unknown; dmSlug?: unknown } | null;
}

function texto(valor: unknown): string {
  return typeof valor === 'string' ? valor.trim() : '';
}

export async function POST(req: Request) {
  const quem = await quemNoPainel().catch(() => null);
  if (!quem) {
    return NextResponse.json({ error: 'Autenticação necessária.' }, { status: 401 });
  }
  if (quem.papel !== 'dono') {
    return NextResponse.json({ error: 'Só o dono pode alterar o escritório.' }, { status: 403 });
  }

  let body: EstadoPostBody;
  try {
    body = (await req.json()) as EstadoPostBody;
  } catch {
    return NextResponse.json({ error: 'JSON inválido' }, { status: 400 });
  }

  const slug = texto(body.slug);
  if (!slug) return NextResponse.json({ error: 'slug inválido' }, { status: 400 });
  const acao = body.acao as AcaoEstado;
  if (!ACOES.includes(acao)) {
    return NextResponse.json({ error: 'ação inválida' }, { status: 400 });
  }

  try {
    if (acao === 'ocupar_mesa' || acao === 'liberar_mesa') {
      const atual = await lerConfigAssentos();
      const fixados = new Set(atual.fixados ?? []);
      const ocultos = new Set(atual.ocultos ?? []);
      if (acao === 'ocupar_mesa') {
        fixados.add(slug);
        ocultos.delete(slug);
      } else {
        fixados.delete(slug);
        ocultos.add(slug);
      }
      const assentos = await salvarConfigAssentos({
        fixados: [...fixados],
        ocultos: [...ocultos],
      });
      return NextResponse.json({ ok: true, assentos });
    }

    const nome = texto(body.contato?.nome);
    if (!nome) return NextResponse.json({ error: 'nome do contato obrigatório' }, { status: 400 });

    const atual = await lerConfigAssentos();
    const porProjeto = { ...(atual.contatosExtrasPorProjeto ?? {}) };
    const listaAtual = porProjeto[slug] ?? [];

    if (acao === 'vincular_contato') {
      const contato: ContatoCustomConfig = {
        id: `custom-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        nome,
        papel: texto(body.contato?.papel) || 'Contato',
        dmSlug: texto(body.contato?.dmSlug) || null,
      };
      porProjeto[slug] = [...listaAtual, contato];
      const assentos = await salvarConfigAssentos({ contatosExtrasPorProjeto: porProjeto });
      return NextResponse.json({ ok: true, assentos, contato });
    }

    // remover_contato
    const listaNova = listaAtual.filter((c) => c.nome.trim() !== nome);
    if (listaNova.length === listaAtual.length) {
      return NextResponse.json({ error: 'contato não encontrado' }, { status: 404 });
    }
    if (listaNova.length === 0) delete porProjeto[slug];
    else porProjeto[slug] = listaNova;
    const assentos = await salvarConfigAssentos({ contatosExtrasPorProjeto: porProjeto });
    return NextResponse.json({ ok: true, assentos });
  } catch (err) {
    return NextResponse.json(
      { error: (err as Error).message || 'Falha ao atualizar estado do escritorio' },
      { status: 500 },
    );
  }
}
