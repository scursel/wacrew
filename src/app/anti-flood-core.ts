/**
 * Anti-flood: regras puras que decidem se um envio pode sair.
 *
 * Vale para todo envio que passa pela API de controle (MCP, painel, scripts),
 * nunca para o que o operador digita no próprio celular. A recusa vem com o
 * motivo e com o que fazer no lugar, para quem chamou (pessoa ou agente)
 * corrigir o comportamento em vez de só esperar o tempo passar.
 */

export type Regime = 'automacao' | 'painel';

export interface LimitesChat {
  /** Intervalo mínimo entre dois envios para o mesmo chat. */
  intervaloMin_s: number;
  /** Envios por chat numa janela de 10 min. */
  por10min: number;
  /** Envios por chat numa janela de 1 h. */
  porHora: number;
}

export interface LimitesGrupo extends LimitesChat {
  /** Envios citando uma mensagem (reply) por grupo, por hora. */
  citacoesPorHora: number;
  /** Idade máxima da mensagem citada. */
  citacaoIdadeMax_min: number;
  /** Quantas mensagens podem ter chegado depois da citada. */
  citacaoDistanciaMax: number;
  /** Fração máxima das mensagens do grupo na última hora que podem ser da conta. */
  proporcaoMax: number;
  /** Piso da regra de proporção (grupo parado não trava a 1ª resposta). */
  proporcaoPiso: number;
  /**
   * Pessoas diferentes (fora a conta) que precisam ter falado na última hora para a
   * regra de proporção valer. Grupo de atendimento com um ou dois clientes é conversa
   * a dois: responder cada pergunta é o esperado, e o ritmo já segura o excesso.
   */
  proporcaoMinPessoas: number;
}

export interface ConfigAntiFlood {
  ativo: boolean;
  grupo: LimitesGrupo;
  dm: LimitesChat;
  /** Envios automáticos por hora somando todos os chats da conta. */
  contaPorHora: number;
  /** Multiplicador dos limites de ritmo para envio de pessoa pelo painel. */
  painelMultiplicador: number;
  /**
   * Recusas de citação antiga confirmada no mesmo chat podem bloquear a automação. O bloqueio cai
   * sozinho depois de `expira_h` horas (0 = só o operador libera).
   */
  bloqueio: { recusas: number; janela_min: number; expira_h: number };
}

export const CONFIG_PADRAO: ConfigAntiFlood = {
  ativo: true,
  grupo: {
    intervaloMin_s: 20,
    por10min: 4,
    porHora: 12,
    citacoesPorHora: 6,
    citacaoIdadeMax_min: 30,
    citacaoDistanciaMax: 40,
    proporcaoMax: 0.1,
    proporcaoPiso: 3,
    proporcaoMinPessoas: 3,
  },
  dm: { intervaloMin_s: 5, por10min: 8, porHora: 30 },
  contaPorHora: 40,
  painelMultiplicador: 2,
  bloqueio: { recusas: 3, janela_min: 60, expira_h: 12 },
};

/** Mescla um override parcial (arquivo de config) sobre o padrão, ignorando lixo. */
export function mesclarConfig(override: unknown): ConfigAntiFlood {
  const o = (override && typeof override === 'object' ? override : {}) as Record<string, unknown>;
  const num = (v: unknown, padrao: number) =>
    typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : padrao;
  const sub = <T extends object>(v: unknown, padrao: T): T => {
    const src = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
    const out = { ...padrao } as Record<string, unknown>;
    for (const k of Object.keys(padrao))
      out[k] = num(src[k], (padrao as Record<string, number>)[k] as number);
    return out as T;
  };
  return {
    ativo: typeof o.ativo === 'boolean' ? o.ativo : CONFIG_PADRAO.ativo,
    grupo: sub(o.grupo, CONFIG_PADRAO.grupo),
    dm: sub(o.dm, CONFIG_PADRAO.dm),
    contaPorHora: num(o.contaPorHora, CONFIG_PADRAO.contaPorHora),
    painelMultiplicador: num(o.painelMultiplicador, CONFIG_PADRAO.painelMultiplicador) || 1,
    bloqueio: sub(o.bloqueio, CONFIG_PADRAO.bloqueio),
  };
}

/** Um envio admitido (uma resposta, independente de quantos balões). */
export interface EnvioRegistrado {
  jid: string;
  em: number;
  regime: Regime;
  citou: boolean;
  ticket?: string;
}

/** Mensagem vista no chat (recebida ou da própria conta), mais recente por último. */
export interface MensagemVista {
  id: string;
  em: number;
  fromMe: boolean;
  /** Quem mandou (jid); junta balões seguidos da mesma pessoa numa fala. */
  de?: string;
}

/** Balões seguidos da mesma pessoa, com menos que isto entre eles, são uma fala só. */
const JUNTA_FALA_MS = 2 * 60_000;

/**
 * Agrupa mensagens em falas: quem escreve em vários balões seguidos fala uma vez.
 * Sem remetente conhecido, cada mensagem de terceiros conta sozinha.
 */
export function falas(msgs: readonly MensagemVista[]): MensagemVista[] {
  const quem = (m: MensagemVista) => (m.fromMe ? 'eu' : (m.de ?? `?${m.id}`));
  const out: MensagemVista[] = [];
  for (const m of msgs) {
    const ant = out[out.length - 1];
    if (ant && quem(ant) === quem(m) && m.em - ant.em < JUNTA_FALA_MS) {
      out[out.length - 1] = m;
      continue;
    }
    out.push(m);
  }
  return out;
}

export interface Pedido {
  jid: string;
  regime: Regime;
  agora: number;
  citar?: string;
}

export interface Contexto {
  /** Envios admitidos recentes (todos os chats). */
  envios: readonly EnvioRegistrado[];
  /** Mensagens recentes deste chat, em ordem cronológica. */
  chat: readonly MensagemVista[];
  /** Chat bloqueado para automação (desde quando). */
  bloqueadoDesde?: number;
}

export type Regra =
  | 'bloqueado'
  | 'intervalo'
  | 'ritmo_10min'
  | 'ritmo_hora'
  | 'ritmo_conta'
  | 'citacao_antiga'
  | 'citacoes'
  | 'proporcao';

export interface Recusa {
  ok: false;
  regra: Regra;
  /** Frase completa para quem chamou: o que passou do limite e o que fazer. */
  mensagem: string;
  limite: number;
  atual: number;
  /** Quando a mesma tentativa passaria (só nas regras de ritmo). */
  liberaEm?: number;
}

export type Decisao = { ok: true } | Recusa;

const MIN = 60_000;
const HORA = 60 * MIN;
const JANELA_RESPOSTA_RECENTE_MS = 5 * MIN;

export const ehGrupo = (jid: string): boolean => jid.endsWith('@g.us');

export function recebidaRecente(
  mensagem: MensagemVista | undefined,
  agora: number,
): mensagem is MensagemVista {
  return (
    !!mensagem &&
    !mensagem.fromMe &&
    mensagem.em <= agora &&
    agora - mensagem.em <= JANELA_RESPOSTA_RECENTE_MS
  );
}

/** "em 7 min", "em 40 s": relativo, para não depender de fuso. */
export function emQuanto(ms: number): string {
  const s = Math.max(1, Math.ceil(ms / 1000));
  if (s < 60) return `em ${s} s`;
  const m = Math.ceil(s / 60);
  if (m < 60) return `em ${m} min`;
  const h = Math.floor(m / 60);
  const resto = m % 60;
  return resto ? `em ${h} h ${resto} min` : `em ${h} h`;
}

function idade(ms: number): string {
  const m = Math.round(ms / MIN);
  if (m < 60) return `${Math.max(1, m)} min`;
  const h = Math.floor(m / 60);
  return m % 60 >= 30 ? `${h}h30` : `${h} h`;
}

/** Quando a janela libera uma vaga: a mais antiga dentro dela sai. */
function liberaJanela(datas: number[], janela: number, limite: number): number {
  const ordenadas = [...datas].sort((a, b) => a - b);
  const idx = ordenadas.length - limite;
  return (ordenadas[Math.max(0, idx)] ?? 0) + janela;
}

/**
 * Decide se o envio sai. Ordem: bloqueio, ritmo (chat e conta), e só para
 * automação em grupo as regras de conversa (citação, proporção).
 */
export function avaliar(cfg: ConfigAntiFlood, p: Pedido, ctx: Contexto): Decisao {
  if (!cfg.ativo) return { ok: true };
  const grupo = ehGrupo(p.jid);
  const auto = p.regime === 'automacao';
  const tipo = grupo ? 'grupo' : 'conversa';

  if (auto && ctx.bloqueadoDesde !== undefined) {
    const expira = cfg.bloqueio.expira_h * HORA;
    const liberaEm = expira > 0 ? ctx.bloqueadoDesde + expira : undefined;
    return {
      ok: false,
      regra: 'bloqueado',
      mensagem:
        'Envio automático bloqueado neste chat. Releia as mensagens recentes e, se houver ' +
        'uma resposta pendente, use liberar_anti_flood para este chat. Os limites de envio continuam valendo.' +
        (liberaEm ? ` O bloqueio expira ${emQuanto(liberaEm - p.agora)}.` : ''),
      limite: cfg.bloqueio.recusas,
      atual: cfg.bloqueio.recusas,
      ...(liberaEm ? { liberaEm } : {}),
    };
  }

  const lim: LimitesChat = grupo ? cfg.grupo : cfg.dm;
  const mult = auto ? 1 : cfg.painelMultiplicador;
  const doChat = ctx.envios.filter((e) => e.jid === p.jid).map((e) => e.em);

  const ultimo = Math.max(-Infinity, ...doChat);
  const intervalo = (lim.intervaloMin_s * 1000) / mult;
  if (p.agora - ultimo < intervalo) {
    const libera = ultimo + intervalo;
    return {
      ok: false,
      regra: 'intervalo',
      mensagem:
        `O envio anterior para este ${tipo} saiu há ${Math.round((p.agora - ultimo) / 1000)} s ` +
        `(mínimo ${Math.round(intervalo / 1000)} s). Junte o conteúdo numa mensagem só ou tente de novo ` +
        `${emQuanto(libera - p.agora)}.`,
      limite: Math.round(intervalo / 1000),
      atual: Math.round((p.agora - ultimo) / 1000),
      liberaEm: libera,
    };
  }

  for (const [janela, limite, regra, rotulo] of [
    [10 * MIN, Math.floor(lim.por10min * mult), 'ritmo_10min', '10 min'],
    [HORA, Math.floor(lim.porHora * mult), 'ritmo_hora', '1 hora'],
  ] as const) {
    const dentro = doChat.filter((t) => p.agora - t < janela);
    if (dentro.length >= limite) {
      const libera = liberaJanela(dentro, janela, limite);
      return {
        ok: false,
        regra,
        mensagem:
          `${dentro.length} envios para este ${tipo} em ${rotulo} (limite ${limite}). Uma pessoa não ` +
          'responde nesse ritmo: consolide o que falta numa mensagem só, com os nomes se precisar, ' +
          `ou tente de novo ${emQuanto(libera - p.agora)}.`,
        limite,
        atual: dentro.length,
        liberaEm: libera,
      };
    }
  }

  if (auto) {
    const daConta = ctx.envios
      .filter((e) => e.regime === 'automacao' && p.agora - e.em < HORA)
      .map((e) => e.em);
    if (daConta.length >= cfg.contaPorHora) {
      const libera = liberaJanela(daConta, HORA, cfg.contaPorHora);
      return {
        ok: false,
        regra: 'ritmo_conta',
        mensagem:
          `${daConta.length} envios automáticos na última hora somando todos os chats da conta ` +
          `(limite ${cfg.contaPorHora}). Priorize o que é urgente e tente de novo ${emQuanto(libera - p.agora)}.`,
        limite: cfg.contaPorHora,
        atual: daConta.length,
        liberaEm: libera,
      };
    }
  }

  if (!auto || !grupo) return { ok: true };
  const g = cfg.grupo;
  const ultima = ctx.chat.at(-1);
  const respostaRecente =
    recebidaRecente(ultima, p.agora) && p.citar === ultima.id && ultima.em > ultimo;

  if (p.citar) {
    const idx = ctx.chat.findIndex((m) => m.id === p.citar);
    const cobertura = ctx.chat.length ? p.agora - (ctx.chat[0] as MensagemVista).em : 0;
    const idadeMax = g.citacaoIdadeMax_min * MIN;
    const citada = idx >= 0 ? (ctx.chat[idx] as MensagemVista) : undefined;
    const depois = idx >= 0 ? ctx.chat.length - 1 - idx : ctx.chat.length;
    const velha = citada ? p.agora - citada.em > idadeMax : cobertura > idadeMax;
    if (velha || depois > g.citacaoDistanciaMax) {
      const quando = citada ? `é de ${idade(p.agora - citada.em)} atrás` : 'é antiga';
      return {
        ok: false,
        regra: 'citacao_antiga',
        mensagem:
          `A mensagem citada ${quando} e tem ${depois} mensagens depois dela (limites ` +
          `${g.citacaoIdadeMax_min} min e ${g.citacaoDistanciaMax} mensagens). Em grupo não se responde ` +
          'o histórico item por item: se o assunto ainda importa, trate numa mensagem geral, sem citar.',
        limite: g.citacaoDistanciaMax,
        atual: depois,
      };
    }

    const citacoes = ctx.envios.filter((e) => e.jid === p.jid && e.citou && p.agora - e.em < HORA);
    if (!respostaRecente && citacoes.length >= g.citacoesPorHora) {
      const libera = liberaJanela(
        citacoes.map((e) => e.em),
        HORA,
        g.citacoesPorHora,
      );
      return {
        ok: false,
        regra: 'citacoes',
        mensagem:
          `${citacoes.length} respostas citando alguém neste grupo na última hora (limite ` +
          `${g.citacoesPorHora}). Responder pessoa por pessoa em grupo vira flood: priorize o que afeta ` +
          'mais gente e responda numa mensagem geral, sem citar.',
        limite: g.citacoesPorHora,
        atual: citacoes.length,
        liberaEm: libera,
      };
    }
  }

  const ultimaHora = falas(ctx.chat.filter((m) => p.agora - m.em < HORA));
  const minhas = ultimaHora.filter((m) => m.fromMe).length;
  const pessoas = new Set(ultimaHora.filter((m) => !m.fromMe).map((m) => m.de ?? `?${m.id}`)).size;
  const permitidas = Math.max(g.proporcaoPiso, Math.ceil(ultimaHora.length * g.proporcaoMax));
  if (!respostaRecente && pessoas >= g.proporcaoMinPessoas && minhas >= permitidas) {
    return {
      ok: false,
      regra: 'proporcao',
      mensagem:
        `A conta falou ${minhas} das ${ultimaHora.length} vezes neste grupo na última hora (balões seguidos contam como uma fala) ` +
        `(limite ${Math.round(g.proporcaoMax * 100)}%, mínimo ${g.proporcaoPiso}). Em grupo a conta participa, ` +
        'não domina a conversa: escolha só o mais importante e deixe o resto para depois.',
      limite: permitidas,
      atual: minhas,
    };
  }

  return { ok: true };
}

/** Quantas tentativas de citar histórico confirmado na janela bloqueiam o chat. */
export function deveBloquear(
  cfg: ConfigAntiFlood,
  recusasDoChat: readonly number[],
  agora: number,
): boolean {
  const janela = cfg.bloqueio.janela_min * MIN;
  return recusasDoChat.filter((t) => agora - t < janela).length >= cfg.bloqueio.recusas;
}

/** Comando do operador no self-chat: "libera <chat>" ou "libera todos". */
export function parseLibera(texto: string): { alvo: string } | null {
  const m = /^\s*libera\s+(.+?)\s*$/i.exec(texto ?? '');
  return m?.[1] ? { alvo: m[1] } : null;
}
