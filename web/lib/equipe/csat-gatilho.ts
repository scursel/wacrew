import { sendableDmJid } from '../contacts';
import { obterContatoCrm } from '../contatos-crm';
import {
  devePerguntarCsat,
  lerEnviosCsat,
  telefoneCanonicoDaDm,
  textoCsat,
} from '../csat';
import { slugsIrmaosDeDm } from '../dm-irmaos';
import { criarJob, listarJobsDaLinhaEstrito } from '../jobs';
import { chaveDe, idDaLinhaPadrao, separarChave, slugDeChave } from '../linhas';
import { lerOrcamentos } from '../orcamentos';
import { statusEfetivo } from '../orcamento-status';
import { registroDeLinhas } from '../paths';
import { readTriage } from '../triage';
import { lerConfigDono } from './departamentos';
import { contatosDeIdentidadeDaLinha } from './identidade';

/**
 * Gatilho do CSAT na resolução (F7): depois de um "resolver" que de fato
 * aplicou, cria o job da pesquisa quando todas as condições valem — opt-in do
 * dono ligado, conversa direta (DM), não adiada, sem orçamento enviado
 * pendente, sem pergunta ao mesmo telefone nos últimos 30 dias e sem job de
 * avaliação já pendente. Modo confirmar nasce `aguardando_aprovacao` (nada sai
 * sozinho); autônomo nasce `agendada`. Qualquer falha vira `false` silencioso:
 * a pesquisa nunca derruba o encerramento do atendimento.
 *
 * Isolamento multi-linha: contatos, chaves de triage/CRM/jobs e autonomia
 * ficam na própria linha (`registroDeLinhas` + `contatosDeIdentidadeDaLinha`).
 * Consentimento e janela de 30 dias continuam globais por telefone.
 */
export interface EntradaCsatPosResolver {
  slug: string;
  canonico: string;
  /** Chave canônica da conversa (ponto único de `chave-conversa.ts`). */
  chave: string;
  /** Responsável à época do resolver (carimba a nota quando ela volta). */
  agente: string;
  departamentoId: string | null;
  existentes: ReadonlySet<string>;
}

function maiorIso(mapa: Record<string, string>, chaves: readonly string[]): string | undefined {
  let melhor: string | undefined;
  for (const c of chaves) {
    const v = mapa[c];
    if (v && (!melhor || v > melhor)) melhor = v;
  }
  return melhor;
}

async function orcamentoPendente(chaves: readonly string[]): Promise<boolean> {
  const store = await lerOrcamentos().catch(() => null);
  if (!store) return false;
  const regs = Object.values(store.registros ?? {}).filter((r) => chaves.includes(r.chave));
  if (regs.some((reg) => statusEfetivo(reg, false) === 'enviado')) return true;

  const marcado = maiorIso(store.manual, chaves);
  if (!marcado) return false;
  const corte = maiorIso(store.removidos, chaves) ?? '';
  if (!(marcado > corte)) return false;

  const decisaoMaisRecente = regs
    .filter((r) => {
      const st = statusEfetivo(r, false);
      return st === 'aprovado' || st === 'recusado' || st === 'sem_retorno';
    })
    .map((r) => r.atualizadoEm)
    .sort()
    .at(-1);
  if (decisaoMaisRecente && decisaoMaisRecente >= marcado) return false;
  if (
    regs.some((r) => {
      const st = statusEfetivo(r, false);
      return (
        (st === 'aprovado' || st === 'recusado' || st === 'sem_retorno') &&
        r.criadoEm === marcado
      );
    })
  ) {
    return false;
  }
  return true;
}

async function veiculoDaConversa(ids: readonly string[]): Promise<string | null> {
  for (const id of ids) {
    const contato = await obterContatoCrm(id).catch(() => null);
    if (!contato) continue;
    const cru = contato as unknown as {
      veiculos?: Array<{ modelo?: string; marca?: string; ano?: number; principal?: boolean }>;
      camposCustom?: Record<string, string>;
    };
    const lista = Array.isArray(cru.veiculos) ? cru.veiculos : [];
    const principal = lista.find((v) => v?.principal) ?? lista[0];
    if (principal) {
      const texto = [principal.marca, principal.modelo, principal.ano ? String(principal.ano) : '']
        .filter(Boolean)
        .join(' ')
        .trim();
      if (texto) return texto;
    }
    const legado = cru.camposCustom?.veiculo?.trim();
    if (legado) return legado;
  }
  return null;
}

export async function agendarCsatPosResolver(entrada: EntradaCsatPosResolver): Promise<boolean> {
  try {
    const cfg = await lerConfigDono();
    if (!cfg.csatAtivo) return false;

    const registro = registroDeLinhas();
    const linhaPadrao = idDaLinhaPadrao(registro);
    const { linha } = separarChave(entrada.chave, registro);
    const slugLocal = slugDeChave(entrada.slug, registro);
    const canonicoLocal = slugDeChave(entrada.canonico, registro);
    const chaveLinha = chaveDe(linha, slugDeChave(entrada.chave, registro), registro);
    const canonicoLinha = chaveDe(linha, canonicoLocal, registro);
    const slugLinha = chaveDe(linha, slugLocal, registro);

    const contatos = await contatosDeIdentidadeDaLinha(linha).catch(() => null);
    const telefone =
      telefoneCanonicoDaDm(slugLinha, contatos?.phones) ??
      telefoneCanonicoDaDm(canonicoLinha, contatos?.phones) ??
      telefoneCanonicoDaDm(slugLocal, contatos?.phones);
    if (!telefone) return false;

    const digitos = /^dm-(\d+)$/.exec(slugLocal)?.[1] ?? /^dm-(\d+)$/.exec(canonicoLocal)?.[1];
    if (!digitos) return false;
    const jid = contatos ? sendableDmJid(contatos, digitos) : `${digitos}@s.whatsapp.net`;
    if (!jid) return false;

    // Existentes e irmãos só desta linha (nunca slugs nus da padrão misturados).
    const existentesDaLinha = new Set<string>();
    for (const e of entrada.existentes) {
      const { linha: l, slug: s } = separarChave(e, registro);
      if (l === linha) {
        existentesDaLinha.add(s);
        existentesDaLinha.add(chaveDe(linha, s, registro));
      } else if (linha === linhaPadrao && !e.includes('--')) {
        existentesDaLinha.add(s);
      }
    }
    existentesDaLinha.add(slugLocal);
    existentesDaLinha.add(canonicoLocal);
    const irmaosLocais = contatos
      ? slugsIrmaosDeDm(slugLocal, contatos, existentesDaLinha)
      : [slugLocal];
    const irmaosChave = irmaosLocais.map((s) => chaveDe(linha, s, registro));

    // Chaves de permissão/triage/orçamento: só compostas (ou slug se for a padrão).
    const chavesDaLinha = [
      ...new Set([
        chaveLinha,
        canonicoLinha,
        slugLinha,
        entrada.chave,
        entrada.canonico,
        ...(linha === linhaPadrao ? [slugLocal, canonicoLocal, ...irmaosLocais] : []),
        ...irmaosChave,
      ]),
    ];

    const triage = await readTriage().catch(() => null);
    const agoraMs = Date.now();
    const snoozed = triage ? maiorIso(triage.snoozedUntil, chavesDaLinha) : undefined;
    if (snoozed && Date.parse(snoozed) > agoraMs) return false;

    if (await orcamentoPendente(chavesDaLinha)) return false;

    // Consentimento / janela de 30 dias: global por telefone.
    const envios = await lerEnviosCsat();
    if (!devePerguntarCsat(envios, telefone, agoraMs)) return false;

    let pendentes: Awaited<ReturnType<typeof listarJobsDaLinhaEstrito>> = [];
    try {
      pendentes = await listarJobsDaLinhaEstrito(linha);
    } catch {
      return false;
    }
    const jaPendente = pendentes.some(
      (j) =>
        j.tipo === 'csat' &&
        (j.estado === 'aguardando_aprovacao' || j.estado === 'agendada' || j.estado === 'enviando') &&
        (j.chave === chaveLinha ||
          j.chave === entrada.chave ||
          j.chave === canonicoLinha ||
          (j.payload?.linha === linha && j.payload?.telefoneCanonico === telefone)),
    );
    if (jaPendente) return false;

    // Autonomia só nas chaves desta linha — nunca slugLocal sozinho em linha extra.
    const autonomo = Boolean(triage && chavesDaLinha.some((c) => triage.autonomo[c]));
    const veiculo = await veiculoDaConversa([
      chaveLinha,
      canonicoLinha,
      slugLinha,
      ...irmaosChave,
      ...(linha === linhaPadrao ? [slugLocal, canonicoLocal] : []),
    ]);

    await criarJob({
      tipo: 'csat',
      chave: chaveLinha,
      slug: slugLocal,
      linha,
      jid,
      texto: textoCsat(veiculo),
      executarEm: new Date(agoraMs).toISOString(),
      estado: autonomo ? 'agendada' : 'aguardando_aprovacao',
      criadoPor: entrada.agente,
      payload: {
        telefoneCanonico: telefone,
        agente: entrada.agente,
        ...(entrada.departamentoId ? { departamentoId: entrada.departamentoId } : {}),
        linha,
      },
    });
    return true;
  } catch {
    return false;
  }
}
