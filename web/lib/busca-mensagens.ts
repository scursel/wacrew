import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { normalizarBusca } from './busca';
import type { ContatoCrm } from './contatos-crm';
import { chaveDe, linhasAtivas, separarChave } from './linhas';
import { formatarPlaca } from './placa';
import { DATA_DIR, dirDaLinha, registroDeLinhas, safeDataPathLinha } from './paths';
import { buscarPorPlaca } from './veiculos';

export interface ResultadoBuscaMensagem {
  id: string;
  slug: string;
  linha?: string;
  groupName: string;
  senderName: string;
  fromMe: boolean;
  /**
   * Carimbo do envio pela própria conta. `senderName` achata todo envio próprio
   * como "Você"; com estes campos a exibição aplica a autoria de quem lê
   * (ver `autoria` em caixa.ts — a Timeline já a aplica sobre eles).
   */
  ator?: string;
  usuario?: string;
  origem?: string;
  timestamp: string;
  trecho: string;
  source: 'mensagem' | 'transcricao';
}

/** Veículo cuja placa casa com a consulta (seção própria na paleta ⌘K). */
export interface ResultadoBuscaVeiculo {
  /** Id do contato no CRM. */
  id: string;
  /** Slug/chave da conversa, para navegar. */
  slug: string;
  nome: string;
  /** Placa formatada para exibição. */
  placa: string;
  modelo: string;
}

function extrairTrecho(texto: string, consulta: string): string {
  const normTexto = normalizarBusca(texto);
  const normQ = normalizarBusca(consulta.trim());
  const idx = normTexto.indexOf(normQ);
  if (idx < 0) return texto.slice(0, 140);
  const start = Math.max(0, idx - 45);
  const end = Math.min(texto.length, idx + normQ.length + 75);
  const prefix = start > 0 ? '…' : '';
  const suffix = end < texto.length ? '…' : '';
  return `${prefix}${texto.slice(start, end).trim()}${suffix}`;
}

export async function buscarMensagens(opts: {
  q: string;
  slug?: string;
  allowedSlugs?: ReadonlySet<string>;
  limit?: number;
  offset?: number;
  dataDir?: string;
}): Promise<{ total: number; resultados: ResultadoBuscaMensagem[]; veiculos: ResultadoBuscaVeiculo[] }> {
  const consulta = opts.q.trim();
  const qNorm = normalizarBusca(consulta);
  if (!qNorm) return { total: 0, resultados: [], veiculos: [] };

  const root = opts.dataDir ?? DATA_DIR;
  // F9: produção varre cada linha pelo DATA_DIR dela e filtra pela CHAVE
  // completa (antes: só a raiz, e a seção de veículos aceitava o slug puro,
  // vazando placa da ficha da outra linha). `dataDir` explícito (testes)
  // mantém a varredura legada de uma pasta só.
  interface AlvoBusca { chave: string; puro: string; linha?: string }
  let alvos: AlvoBusca[] = [];
  const registroBusca = opts.dataDir ? null : registroDeLinhas();
  if (opts.slug) {
    if (opts.allowedSlugs && !opts.allowedSlugs.has(opts.slug)) {
      const { linha, slug: puro } = registroBusca ? separarChave(opts.slug, registroBusca) : { linha: undefined, slug: opts.slug };
      const chaveAlvo = registroBusca ? chaveDe(linha!, puro, registroBusca) : opts.slug;
      if (!opts.allowedSlugs.has(chaveAlvo)) return { total: 0, resultados: [], veiculos: [] };
    }
    if (registroBusca) {
      const { linha, slug: puro } = separarChave(opts.slug, registroBusca);
      alvos = [{ chave: chaveDe(linha, puro, registroBusca), puro, linha }];
    } else {
      alvos = [{ chave: opts.slug, puro: opts.slug }];
    }
  } else if (opts.dataDir) {
    const entries = await readdir(root, { withFileTypes: true }).catch(() => []);
    for (const e of entries) {
      if (!e.isDirectory() || e.name.startsWith('.')) continue;
      if (opts.allowedSlugs && !opts.allowedSlugs.has(e.name)) continue;
      alvos.push({ chave: e.name, puro: e.name });
    }
  } else if (registroBusca) {
    for (const linha of linhasAtivas(registroBusca)) {
      const entries = await readdir(dirDaLinha(linha.id, registroBusca), { withFileTypes: true }).catch(() => []);
      for (const e of entries) {
        if (!e.isDirectory() || e.name.startsWith('.')) continue;
        if (linha.padrao && e.name === 'linhas' && registroBusca.linhas.some((l) => !l.padrao)) continue;
        const chave = chaveDe(linha.id, e.name, registroBusca);
        if (opts.allowedSlugs && !opts.allowedSlugs.has(chave)) continue;
        alvos.push({ chave, puro: e.name, linha: linha.id });
      }
    }
  }

  const hits: ResultadoBuscaMensagem[] = [];

  for (const { chave: slug, puro, linha } of alvos) {
    let jsonlPath: string;
    try {
      jsonlPath = opts.dataDir ? join(root, puro, 'messages.jsonl') : safeDataPathLinha(linha, puro, 'messages.jsonl');
    } catch {
      continue;
    }

    const raw = await readFile(jsonlPath, 'utf8').catch(() => '');
    if (!raw) continue;

    // Carrega transcrições do slug (se existirem) indexadas por basename de mediaPath.
    const transDir = opts.dataDir ? join(root, puro, 'transcripts') : safeDataPathLinha(linha, puro, 'transcripts');
    const transFiles = await readdir(transDir).catch(() => []);
    const transcripts = new Map<string, string>();
    for (const f of transFiles) {
      if (!f.endsWith('.txt')) continue;
      const content = await readFile(join(transDir, f), 'utf8').catch(() => '');
      if (content.trim()) transcripts.set(f.slice(0, -4), content.trim());
    }

    for (const line of raw.split('\n')) {
      if (!line.trim()) continue;
      try {
        const rec = JSON.parse(line) as {
          id?: string;
          group?: string;
          senderName?: string;
          fromMe?: boolean;
          ator?: string;
          usuario?: string;
          origem?: string;
          timestamp?: string;
          text?: string;
          mediaPath?: string | null;
        };
        if (!rec.id) continue;
        const text = rec.text ?? '';
        const mediaBase = rec.mediaPath ? rec.mediaPath.split('/').pop() ?? '' : '';
        const trans = mediaBase ? transcripts.get(mediaBase) ?? '' : '';

        if (text && normalizarBusca(text).includes(qNorm)) {
          hits.push({
            id: rec.id,
            slug,
            linha,
            groupName: rec.group || slug,
            senderName: rec.fromMe ? 'Você' : rec.senderName || 'Contato',
            fromMe: Boolean(rec.fromMe),
            ...(rec.fromMe ? { ator: rec.ator, usuario: rec.usuario, origem: rec.origem } : {}),
            timestamp: rec.timestamp ?? '',
            trecho: extrairTrecho(text, consulta),
            source: 'mensagem',
          });
        } else if (trans && normalizarBusca(trans).includes(qNorm)) {
          hits.push({
            id: rec.id,
            slug,
            linha,
            groupName: rec.group || slug,
            senderName: rec.fromMe ? 'Você' : rec.senderName || 'Contato',
            fromMe: Boolean(rec.fromMe),
            ...(rec.fromMe ? { ator: rec.ator, usuario: rec.usuario, origem: rec.origem } : {}),
            timestamp: rec.timestamp ?? '',
            trecho: extrairTrecho(trans, consulta),
            source: 'transcricao',
          });
        }
      } catch {
        /* linha corrompida */
      }
    }
  }

  hits.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  const offset = Math.max(0, opts.offset ?? 0);
  const limit = Math.min(100, Math.max(1, opts.limit ?? 30));

  // Veículos por placa: a mesma consulta que busca mensagens também acha a
  // ficha do veículo (placa parcial, formatada ou não).
  let veiculos: ResultadoBuscaVeiculo[] = [];
  try {
    const crmRaw = JSON.parse(await readFile(join(opts.dataDir ?? DATA_DIR, '.contatos-crm.json'), 'utf8')) as Record<
      string,
      ContatoCrm
    >;
    const registroVeiculos = registroBusca ?? registroDeLinhas();
    const contatos = Object.values(crmRaw && typeof crmRaw === 'object' ? crmRaw : {}).filter((c) => {
      if (!c || typeof c !== 'object' || typeof c.id !== 'string') return false;
      if (opts.slug) {
        const alvo = separarChave(opts.slug, registroVeiculos);
        const doContato = separarChave(c.id, registroVeiculos);
        if (alvo.linha !== doContato.linha || alvo.slug !== doContato.slug) return false;
      }
      // F9: só a chave completa libera a placa — slug puro cruzava linhas.
      if (opts.allowedSlugs && !opts.allowedSlugs.has(c.id)) return false;
      return true;
    });
    veiculos = buscarPorPlaca(contatos, consulta).map((r) => ({
      id: r.id,
      slug: r.id,
      nome: r.nome,
      placa: formatarPlaca(r.veiculo.placaNormalizada),
      modelo: r.veiculo.modelo,
    }));
  } catch {
    veiculos = [];
  }

  return {
    total: hits.length,
    resultados: hits.slice(offset, offset + limit),
    veiculos,
  };
}
