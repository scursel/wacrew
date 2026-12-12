/**
 * Status de orçamento + follow-ups (Feature 4, spec L6): transições puras e
 * reconciliação do `sem_retorno` automático. Sem I/O — a rota persiste via
 * `alterarOrcamentos` e busca os jobs do coletor para decidir o automático.
 */

export type StatusOrcamento = "enviado" | "aprovado" | "recusado" | "sem_retorno";

export interface ItemOrcamento {
  descricao: string;
  qtd: number;
  valorCentavos: number;
}

export interface OrcamentoRegistro {
  id: string;
  /** Chave de conversa (composta na multi-linha; slug puro na principal). */
  chave: string;
  veiculoId?: string;
  itens?: ItemOrcamento[];
  totalCentavos?: number;
  status: StatusOrcamento;
  motivoRecusa?: string;
  criadoEm: string;
  atualizadoEm: string;
  enviadoPor: string;
  historico: Array<{
    em: string;
    de?: StatusOrcamento;
    para: StatusOrcamento;
    por: string;
    motivo?: string;
  }>;
  followups: { h24Em?: string; h48Em?: string; respostasClienteEm?: string };
}

const TRANSICOES: Record<StatusOrcamento, StatusOrcamento[]> = {
  enviado: ["aprovado", "recusado", "sem_retorno"],
  sem_retorno: ["aprovado", "recusado"],
  aprovado: [],
  recusado: [],
};

/**
 * Vale transicionar `de → para`? Aprovado/recusado são terminais — só o dono
 * corrige (`correcaoDono`), e a correção fica registrada no histórico.
 */
export function podeTransicionar(
  de: StatusOrcamento,
  para: StatusOrcamento,
  correcaoDono = false,
): boolean {
  if (de === para) return false;
  if (TRANSICOES[de].includes(para)) return true;
  return correcaoDono && (de === "aprovado" || de === "recusado");
}

/**
 * Aplica a transição (pura: devolve registro novo) ou lança com o motivo em
 * pt-BR para a rota responder 400/409. `por` é login/`@dono`/`sistema`.
 */
export function transicionarStatus(
  reg: OrcamentoRegistro,
  para: StatusOrcamento,
  opts: { por: string; motivo?: string; agoraIso: string; correcaoDono?: boolean },
): OrcamentoRegistro {
  if (!podeTransicionar(reg.status, para, opts.correcaoDono)) {
    throw new Error(
      `não dá para passar o orçamento de "${reg.status}" para "${para}"${reg.status === "aprovado" || reg.status === "recusado" ? " (só o dono corrige)" : ""}`,
    );
  }
  return {
    ...reg,
    status: para,
    atualizadoEm: opts.agoraIso,
    ...(para === "recusado" && opts.motivo ? { motivoRecusa: opts.motivo } : {}),
    historico: [
      ...reg.historico,
      {
        em: opts.agoraIso,
        de: reg.status,
        para,
        por: opts.por,
        ...(opts.motivo ? { motivo: opts.motivo } : {}),
      },
    ],
  };
}

/**
 * Status efetivo na leitura: `enviado` cujo follow-up de 48h já saiu (job
 * `enviada`) sem resposta do cliente vira `sem_retorno` — a reconciliação da
 * rota persiste essa transição com `por: 'sistema'`.
 */
export function statusEfetivo(reg: OrcamentoRegistro, h48Enviada: boolean): StatusOrcamento {
  if (reg.status === "enviado" && h48Enviada && !reg.followups.respostasClienteEm) {
    return "sem_retorno";
  }
  return reg.status;
}

/** Registro reconciliado (novo objeto) ou null quando nada muda. */
export function reconciliarSemRetorno(
  reg: OrcamentoRegistro,
  h48Enviada: boolean,
  agoraIso: string,
): OrcamentoRegistro | null {
  if (statusEfetivo(reg, h48Enviada) === reg.status) return null;
  return transicionarStatus(reg, "sem_retorno", { por: "sistema", agoraIso });
}

/** Estado inicial do job de follow-up pelo modo da conversa: nunca sai sozinho no confirmar. */
export function estadoInicialFollowup(autonomo: boolean): "agendada" | "aguardando_aprovacao" {
  return autonomo ? "agendada" : "aguardando_aprovacao";
}

/** Motivos comuns de recusa (select da UI) + texto livre do atendente. */
export const MOTIVOS_RECUSA_COMUNS = [
  "preço",
  "vai fazer depois",
  "fez em outro lugar",
  "outro",
] as const;
