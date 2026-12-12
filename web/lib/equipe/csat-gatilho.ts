import { sendableDmJid } from '../contacts';
import { obterContatoCrm } from '../contatos-crm';
import {
  devePerguntarCsat,
  lerEnviosCsat,
  telefoneCanonicoDaDm,
  textoCsat,
} from '../csat';
import { slugsIrmaosDeDm } from '../dm-irmaos';
import { criarJob, listarJobs } from '../jobs';
import { linhaDeChave } from '../linhas';
import { lerOrcamentos } from '../orcamentos';
import { readTriage } from '../triage';
import { lerConfigDono } from './departamentos';
import { contatosDeIdentidade } from './identidade';

/**
 * Gatilho do CSAT na resolução (F7): depois de um "resolver" que de fato
 * aplicou, cria o job da pesquisa quando todas as condições valem — opt-in do
 * dono ligado, conversa direta (DM), não adiada, sem orçamento enviado
 * pendente, sem pergunta ao mesmo telefone nos últimos 30 dias e sem job de
 * avaliação já pendente. Modo confirmar nasce `aguardando_aprovacao` (nada sai
 * sozinho); autônomo nasce `agendada`. Qualquer falha vira `false` silencioso:
 * a pesquisa nunca derruba o encerramento do atendimento.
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

/** Orçamento enviado ainda pendente nesta conversa? (marcação manual de hoje; status da F4 quando existir.) */
async function orcamentoPendente(chaves: readonly string[]): Promise<boolean> {
  const store = await lerOrcamentos().catch(() => null);
  if (!store) return false;
  const futuro = store as unknown as {
    registros?: Record<string, { status?: string }>;
  };
  if (futuro.registros) {
    for (const c of chaves) {
      if (futuro.registros[c]?.status === 'enviado') return true;
    }
  }
  const marcado = maiorIso(store.manual, chaves);
  if (!marcado) return false;
  const corte = maiorIso(store.removidos, chaves) ?? '';
  return marcado > corte;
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

    const contatos = await contatosDeIdentidade().catch(() => null);
    const telefone =
      telefoneCanonicoDaDm(entrada.slug, contatos?.phones) ??
      telefoneCanonicoDaDm(entrada.canonico, contatos?.phones);
    if (!telefone) return false;

    const digitos = /^dm-(\d+)$/.exec(entrada.slug.trim())?.[1] ?? /^dm-(\d+)$/.exec(entrada.canonico.trim())?.[1];
    const jid = contatos && digitos ? sendableDmJid(contatos, digitos) : digitos ? `${digitos}@s.whatsapp.net` : null;
    if (!jid) return false;

    const irmaos = contatos ? slugsIrmaosDeDm(entrada.slug, contatos, entrada.existentes) : [entrada.slug];
    const chaves = [...new Set([entrada.slug, entrada.canonico, entrada.chave, ...irmaos])];

    const triage = await readTriage().catch(() => null);
    const agoraMs = Date.now();
    const snoozed = triage ? maiorIso(triage.snoozedUntil, chaves) : undefined;
    if (snoozed && Date.parse(snoozed) > agoraMs) return false;

    if (await orcamentoPendente(chaves)) return false;

    const envios = await lerEnviosCsat();
    if (!devePerguntarCsat(envios, telefone, agoraMs)) return false;

    const pendentes = await listarJobs().catch(() => []);
    const jaPendente = pendentes.some(
      (j) =>
        j.tipo === 'csat' &&
        (j.estado === 'aguardando_aprovacao' || j.estado === 'agendada' || j.estado === 'enviando') &&
        (j.slug === entrada.slug || j.chave === entrada.chave || j.payload?.telefoneCanonico === telefone),
    );
    if (jaPendente) return false;

    const autonomo = Boolean(
      triage && (triage.autonomo[entrada.slug] || triage.autonomo[entrada.canonico] || triage.autonomo[entrada.chave]),
    );
    const veiculo = await veiculoDaConversa([entrada.canonico, entrada.slug]);

    await criarJob({
      tipo: 'csat',
      chave: entrada.chave,
      slug: entrada.slug,
      jid,
      texto: textoCsat(veiculo),
      executarEm: new Date(agoraMs).toISOString(),
      estado: autonomo ? 'agendada' : 'aguardando_aprovacao',
      criadoPor: entrada.agente,
      payload: {
        telefoneCanonico: telefone,
        agente: entrada.agente,
        ...(entrada.departamentoId ? { departamentoId: entrada.departamentoId } : {}),
        linha: linhaDeChave(entrada.chave),
      },
    });
    return true;
  } catch {
    return false;
  }
}
