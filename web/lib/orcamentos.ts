/**
 * Orçamentos enviados: quem recebeu orçamento é cliente (oficina/autocenter, sem
 * contrato). Três fontes somam:
 *  - texto, legenda ou nome do PDF que a própria conta mandou (determinístico);
 *  - foto/print que a conta mandou, lido por um modelo de visão (cache em disco);
 *  - marcação manual do operador (botão "Orçamento enviado").
 * O desmarcar manual vale contra tudo que veio antes dele.
 */
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { writeJsonAtomic } from './json-store';
import { lerLinhasSincrono, normalizarChave } from './linhas';
import {
  transicionarStatus,
  type ItemOrcamento,
  type OrcamentoRegistro,
  type StatusOrcamento,
} from './orcamento-status';
import { DATA_DIR } from './paths';

/**
 * Chave de conversa nos mapas de orçamento (multi-linha, fatia 2): padrão
 * fica no slug legado; demais em `<linha>--<slug>`. O registro é lido do
 * `dataDir` dado (default = painel); inválido cai para a heurística de
 * `normalizarChave` sem registro, que preserva o prefixo com cara de linha.
 */
function chaveDeOrcamento(slugOuChave: string, dataDir: string = DATA_DIR): string {
  let registro;
  try {
    registro = lerLinhasSincrono(dataDir);
  } catch {
    registro = undefined;
  }
  const normalizada = normalizarChave(slugOuChave, registro);
  // `resumirOrcamentos` não recebe dataDir: se o registro em mãos não conhece
  // a linha do composto, não o colapse (uma chave já composta é chave, não
  // nome cru) — a heurística sem registro preserva o prefixo.
  if (slugOuChave.includes('--') && !normalizada.includes('--')) return normalizarChave(slugOuChave);
  return normalizada;
}

export interface MsgOrcamento {
  id: string;
  timestamp: string;
  fromMe?: boolean;
  type: string;
  text?: string | null;
}

export interface VeredictoVisao {
  orcamento: boolean;
  em: string;
}

export interface StoreOrcamentos {
  /** slug → quando o operador marcou "orçamento enviado". */
  manual: Record<string, string>;
  /** slug → quando o operador desmarcou: o que veio antes deixa de contar. */
  removidos: Record<string, string>;
  /** id da mensagem (imagem) → o que o modelo de visão achou. */
  visao: Record<string, VeredictoVisao>;
  /** id → registro estruturado de orçamento (Feature 4); ausente no arquivo legado. */
  registros: Record<string, OrcamentoRegistro>;
  /** Config do dono: texto dos follow-ups 24h/48h (com `{veiculo}`). */
  config: { followupTexto?: string };
}

export const TEXTO_FOLLOWUP_PADRAO =
  'Passando por aqui: conseguiu ver o orçamento{veiculo}? Qualquer dúvida me chama por aqui.';

/** Texto do follow-up com o veículo (quando houver) interpolado, sem slot vazio quebrado. */
export function textoFollowup(config: StoreOrcamentos['config'], veiculo?: string | null): string {
  const base = config.followupTexto?.trim() ? config.followupTexto : TEXTO_FOLLOWUP_PADRAO;
  const nome = veiculo?.trim() ? ` do ${veiculo.trim()}` : '';
  return base.replaceAll('{veiculo}', nome);
}

export interface ResumoOrcamentos {
  total: number;
  ultimo: string | null;
  manual: boolean;
}

const PALAVRA = /or[çc]amento|or[çc]to\b|\bor[çc]\.?\s*n[ºo°]?\s*\d/i;
const VALOR = /R\$\s*\d/;

/** Mídia da própria conta que o modelo de visão deve olhar (sem legenda que já resolva). */
export function precisaVisao(m: MsgOrcamento): boolean {
  return Boolean(m.fromMe) && m.type === 'image' && !PALAVRA.test(m.text ?? '');
}

/**
 * Orçamento pelo que está escrito: PDF/imagem com "orçamento" no nome ou legenda,
 * ou texto com a palavra E um valor em R$ ("faz um orçamento" sozinho não conta).
 */
export function ehOrcamentoPorTexto(m: MsgOrcamento): boolean {
  if (!m.fromMe) return false;
  const texto = m.text ?? '';
  if (!PALAVRA.test(texto)) return false;
  if (m.type === 'document' || m.type === 'image' || m.type === 'video') return true;
  return m.type === 'text' && VALOR.test(texto);
}

/** Maior valor de `mapa` entre as chaves (DM partido: telefone e LID contam juntos). */
function maiorDe(mapa: Record<string, string>, chaves: readonly string[]): string | undefined {
  let maior: string | undefined;
  for (const k of chaves) {
    const v = Object.hasOwn(mapa, k) ? mapa[k] : undefined;
    if (v && (!maior || v > maior)) maior = v;
  }
  return maior;
}

/**
 * `slug` pode ser uma lista: as duas pontas de um DM partido (telefone e LID),
 * com `mensagens` já fundidas. Marcação e desmarcação valem de qualquer ponta.
 */
export function resumirOrcamentos(
  slug: string | readonly string[],
  mensagens: ReadonlyArray<MsgOrcamento>,
  store: StoreOrcamentos,
): ResumoOrcamentos {
  const chaves = (typeof slug === 'string' ? [slug] : slug).map((s) => chaveDeOrcamento(s));
  const corte = maiorDe(store.removidos, chaves) ?? '';
  let total = 0;
  let ultimo: string | null = null;
  for (const m of mensagens) {
    if (!m.fromMe || m.timestamp <= corte) continue;
    const viaVisao = m.type === 'image' && Object.hasOwn(store.visao, m.id) && store.visao[m.id].orcamento === true;
    if (!ehOrcamentoPorTexto(m) && !viaVisao) continue;
    total++;
    if (!ultimo || m.timestamp > ultimo) ultimo = m.timestamp;
  }
  const marcado = maiorDe(store.manual, chaves);
  const manual = Boolean(marcado && marcado > corte);
  if (manual && total === 0) total = 1;
  if (manual && marcado && (!ultimo || marcado > ultimo)) ultimo = marcado;
  return { total, ultimo, manual };
}

const arquivo = (dataDir = DATA_DIR) => join(dataDir, '.orcamentos.json');

export async function lerOrcamentos(dataDir = DATA_DIR): Promise<StoreOrcamentos> {
  try {
    const j = JSON.parse(await readFile(arquivo(dataDir), 'utf8')) as Partial<StoreOrcamentos>;
    return {
      manual: j.manual ?? {},
      removidos: j.removidos ?? {},
      visao: j.visao ?? {},
      registros: j.registros ?? {},
      config: j.config ?? {},
    };
  } catch {
    return { manual: {}, removidos: {}, visao: {}, registros: {}, config: {} };
  }
}

/** Serializa as escritas do processo: a visão grava em paralelo com o botão. */
let fila: Promise<unknown> = Promise.resolve();

export function alterarOrcamentos(
  mudar: (s: StoreOrcamentos) => void,
  dataDir = DATA_DIR,
): Promise<StoreOrcamentos> {
  const passo = fila.then(async () => {
    const s = await lerOrcamentos(dataDir);
    mudar(s);
    await writeJsonAtomic(arquivo(dataDir), s);
    return s;
  });
  fila = passo.catch(() => undefined);
  return passo;
}

/** Botão do operador: marcar conta agora; desmarcar zera o que veio antes. */
export function marcarOrcamento(slug: string, marcado: boolean, agora = new Date(), dataDir = DATA_DIR) {
  const iso = agora.toISOString();
  const chave = chaveDeOrcamento(slug, dataDir);
  return alterarOrcamentos((s) => {
    if (marcado) {
      s.manual[chave] = iso;
    } else {
      delete s.manual[chave];
      s.removidos[chave] = iso;
    }
  }, dataDir);
}

/** Registro mais recente da conversa (o ativo para transições e follow-ups). */
export function registroAtual(
  store: StoreOrcamentos,
  chave: string,
): OrcamentoRegistro | null {
  const alvo = chaveDeOrcamento(chave);
  let melhor: OrcamentoRegistro | null = null;
  for (const r of Object.values(store.registros)) {
    if (r.chave !== alvo) continue;
    if (!melhor || r.criadoEm > melhor.criadoEm) melhor = r;
  }
  return melhor;
}

/** Cria o registro estruturado `enviado` (nasce com os follow-ups do serviço). */
export function criarRegistroOrcamento(
  chave: string,
  opts: {
    por: string;
    agora?: Date;
    itens?: ItemOrcamento[];
    totalCentavos?: number;
    veiculoId?: string;
  },
  dataDir = DATA_DIR,
): Promise<OrcamentoRegistro> {
const agoraIso = (opts.agora ?? new Date()).toISOString();
  const chaveNormalizada = chaveDeOrcamento(chave, dataDir);
  return alterarOrcamentos((s) => {
    const novo: OrcamentoRegistro = {
      id: randomUUID(),
      chave: chaveNormalizada,
      ...(opts.veiculoId ? { veiculoId: opts.veiculoId } : {}),
      ...(opts.itens?.length ? { itens: opts.itens } : {}),
      ...(opts.totalCentavos !== undefined ? { totalCentavos: opts.totalCentavos } : {}),
      status: 'enviado',
      criadoEm: agoraIso,
      atualizadoEm: agoraIso,
      enviadoPor: opts.por,
      historico: [{ em: agoraIso, para: 'enviado', por: opts.por }],
      followups: {},
    };
    s.registros[novo.id] = novo;
    // o registro vira o "manual" da detecção (contadores legados seguem iguais).
    s.manual[chaveNormalizada] = agoraIso;
    return novo;
  }, dataDir).then((s) => {
    const achado = Object.values(s.registros).filter((r) => r.chave === chaveNormalizada)
      .sort((a, b) => (a.criadoEm < b.criadoEm ? 1 : -1))[0];
    return achado as OrcamentoRegistro;
  });
}

/**
 * Transição de status do registro atual da conversa (ou por id).
 * Quando `chaveAutorizada` vem preenchida, o registro por id só avança se
 * pertencer a essa conversa — rejeição não altera estado.
 * Lança com o motivo quando a transição é inválida (a rota responde 409).
 */
export function transicionarRegistroOrcamento(
  chaveOuId: string,
  para: StatusOrcamento,
  opts: {
    por: string;
    motivo?: string;
    agoraIso: string;
    correcaoDono?: boolean;
    /** Chave da conversa autorizada no momento da escrita (equipe). */
    chaveAutorizada?: string;
  },
  dataDir = DATA_DIR,
): Promise<OrcamentoRegistro> {
  return alterarOrcamentos((s) => {
    const porId = s.registros[chaveOuId];
    const reg = porId ?? registroAtual(s, chaveOuId);
    if (!reg) throw new Error('nenhum orçamento registrado nesta conversa');
    if (opts.chaveAutorizada) {
      const autorizada = chaveDeOrcamento(opts.chaveAutorizada, dataDir);
      if (reg.chave !== autorizada) {
        throw new Error('orçamento não pertence a esta conversa');
      }
    }
    s.registros[reg.id] = transicionarStatus(reg, para, opts);
    return s.registros[reg.id] as OrcamentoRegistro;
  }, dataDir).then((s) => {
    // alterarOrcamentos devolve o store; o registro atualizado é o de maior criadoEm
    // quando a busca foi por chave, ou o próprio id quando veio por id.
    const porId = s.registros[chaveOuId];
    return (porId ?? registroAtual(s, chaveOuId)) as OrcamentoRegistro;
  });
}

export type { OrcamentoRegistro, StatusOrcamento, ItemOrcamento };
