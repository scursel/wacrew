import type { Dirent } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { NextResponse } from 'next/server';
import { conversasDaRequisicao } from '@/lib/caixa-dados';
import { buildContacts, numberFromJid, roleOf } from '@/lib/contacts';
import { idDaLinhaPadrao, linhasAtivas, normalizarChave, separarChave } from '@/lib/linhas';
import { DATA_DIR, dirDaLinha, registroDeLinhas, safeDataPathLinha } from '@/lib/paths';
import { parseFiltro, parseSlugs } from '@/lib/sse-filtro';
import { abrirStreamEventos, type FonteStream, type StreamHandle } from '@/lib/sse-stream';
import { parseCursor } from '@/lib/sse-tail';
import { readTriage } from '@/lib/triage';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET /api/events?slug=a,b[&alertar=1][&todos=1][&fromMe=0|1][&ocultar=coletor][&papel=client]
 * Stream SSE das mensagens NOVAS das conversas (linha do messages.jsonl + `slug`),
 * a partir do momento da conexão. Cada evento leva `id:` (cursor por conversa);
 * reenviar em `Last-Event-ID` retoma do buraco. `alertar=1` inclui todas as
 * conversas com `alertar` ligado na triagem; `todos=1` inclui todas as conversas
 * ativas (não silenciadas). É o canal de "plantão" do Monitor e do sino de
 * notificações do painel. Também emite `event: entrega` (transição de uma entrega
 * humanizada dessas conversas: interrompida, entregue…). Atrás do mesmo Basic
 * Auth do painel (proxy.ts cobre /api).
 *
 * Multi-linha (fatia 7): `slug` pode ser a chave completa (`oficina--dm-…`);
 * descoberta, cursor e `.entregas.jsonl` são por linha, e cada evento carrega
 * `linha` além da chave em `slug`. Sem registro de linhas, tudo é a padrão.
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const modoAlertar = url.searchParams.get('alertar') === '1';
  const modoTodos = url.searchParams.get('todos') === '1';
  const registro = registroDeLinhas();
  const padraoId = idDaLinhaPadrao(registro);

  const fontesPorLinha = new Map<string, FonteStream>();
  const fonteDe = (chaveOuSlug: string): FonteStream | null => {
    const { linha, slug } = separarChave(normalizarChave(chaveOuSlug, registro), registro);
    try {
      safeDataPathLinha(linha, slug, 'messages.jsonl');
    } catch {
      return null;
    }
    let fonte = fontesPorLinha.get(linha);
    if (!fonte) {
      fonte = { linha, dataDir: dirDaLinha(linha, registro), slugs: [], padrao: linha === padraoId };
      fontesPorLinha.set(linha, fonte);
    }
    if (!fonte.slugs.includes(slug)) fonte.slugs.push(slug);
    return fonte;
  };

  const pedidos = parseSlugs(url.searchParams);
  for (const s of pedidos) {
    if (!fonteDe(s)) {
      return NextResponse.json({ error: `slug inválido: ${s}` }, { status: 400 });
    }
  }

  if (modoAlertar || modoTodos) {
    const t = await readTriage();
    if (modoAlertar) {
      for (const s of Object.keys(t.alertar).filter((k) => t.alertar[k])) {
        if (!fonteDe(s)) {
          return NextResponse.json({ error: `slug inválido: ${s}` }, { status: 400 });
        }
      }
    }
    if (modoTodos) {
      const grupos = await conversasDaRequisicao();
      for (const g of grupos) {
        if (t.muted[g.chave ?? g.slug]) continue;
        fonteDe(g.chave ?? g.slug);
      }
    }
  }

  const fontes = [...fontesPorLinha.values()];

  if (!fontes.length && !modoAlertar && !modoTodos) {
    return NextResponse.json({ error: 'slug (ou alertar=1 / todos=1) obrigatório' }, { status: 400 });
  }

  const filtro = parseFiltro(url.searchParams);
  const contatos = filtro.papel.size ? await buildContacts() : null;
  const papelDe = (sender: string) =>
    contatos ? roleOf(contatos, numberFromJid(sender)) : ('client' as const);
  const cursor = parseCursor(req.headers.get('last-event-id'));

  const enc = new TextEncoder();
  let handle: StreamHandle | null = null;
  let fechado = false;
  let fechar = () => {
    if (fechado) return;
    fechado = true;
    req.signal.removeEventListener('abort', fechar);
    handle?.close();
  };
  const stream = new ReadableStream({
    start(controller) {
      fechar = () => {
        if (fechado) return;
        fechado = true;
        req.signal.removeEventListener('abort', fechar);
        handle?.close();
        try {
          controller.close();
        } catch {
          /* já fechado pelo runtime */
        }
      };
      const descobrirFontes = modoTodos
        ? async (): Promise<FonteStream[]> => {
            const t = await readTriage().catch(() => null);
            const out: FonteStream[] = [];
            for (const linha of linhasAtivas(registro)) {
              let entries: Dirent[];
              try {
                entries = await readdir(dirDaLinha(linha.id, registro), { withFileTypes: true });
              } catch {
                continue;
              }
              const slugs: string[] = [];
              for (const e of entries) {
                if (!e.isDirectory() || e.name.startsWith('.')) continue;
                if (linha.padrao && e.name === 'linhas' && registro.linhas.some((l) => !l.padrao)) continue;
                const chave = linha.padrao ? e.name : `${linha.id}--${e.name}`;
                if (t?.muted[chave]) continue;
                try {
                  safeDataPathLinha(linha.id, e.name, 'messages.jsonl');
                  slugs.push(e.name);
                } catch {
                  /* ignora */
                }
              }
              if (slugs.length) out.push({ linha: linha.id, dataDir: dirDaLinha(linha.id, registro), slugs, padrao: linha.padrao });
            }
            return out;
          }
        : undefined;
      handle = abrirStreamEventos(
        {
          dataDir: DATA_DIR,
          slugs: [],
          // Sem nenhuma fonte (alertar=1 sem alertas): modo legado, que ainda
          // vigia o .entregas.jsonl/.equipe da raiz como hoje.
          ...(fontes.length ? { fontes } : {}),
          cursor,
          filtro,
          papelDe,
          entregas: true,
          incluirEventos: modoTodos,
          presencas: true,
          descobrirFontes,
        },
        (frame) => {
          if (fechado) return;
          try {
            controller.enqueue(enc.encode(frame));
          } catch {
            fechar();
          }
        },
      );
      req.signal.addEventListener('abort', fechar);
    },
    cancel() {
      fechar();
    },
  });

  return new Response(stream, {
    headers: {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      'x-accel-buffering': 'no',
    },
  });
}
