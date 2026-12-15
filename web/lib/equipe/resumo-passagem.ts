/**
 * Resumo da passagem (F8): o texto que acompanha uma delegação para quem recebe
 * não precisar reler a conversa inteira. Puro e sem IA na fase 1 — monta um
 * rascunho de 1–3 linhas a partir do que já existe (etiquetas, veículo, resumo
 * salvo e a última pergunta do cliente sem resposta) e o atendente edita antes
 * de confirmar. Falha ou ausência de qualquer fonte só encurta o rascunho.
 */

/** Mensagem de confirmação da delegação sem resumo (UI e rota usam a mesma). */
export const MSG_DELEGAR_SEM_RESUMO = 'Delegar sem resumo? Quem receber vai precisar reler a conversa.';

export const MAX_RESUMO_PASSAGEM = 600;
export const MAX_MOTIVO_PASSAGEM = 120;

export interface VeiculoPassagem {
  placa?: string;
  placaNormalizada?: string;
  modelo?: string;
  marca?: string;
  ano?: number;
}

export interface EntradaResumoPassagem {
  /** Assunto/etiquetas e nome da conversa, quando conhecidos. */
  conversa?: { nome?: string; etiquetas?: string[] } | null;
  /** Texto livre legado (`camposCustom.veiculo`) ou veículo estruturado da F1. */
  veiculo?: string | VeiculoPassagem | null;
  /** Último resumo salvo da conversa (`.resumos-conversa.json`), se houver. */
  ultimoResumo?: string | null;
  /** Nome do departamento atual da conversa, se houver. */
  departamentoAtual?: string | null;
  /** Última pergunta do cliente ainda sem resposta, se houver. */
  pendente?: string | null;
}

function umaLinha(texto: string, max: number): string {
  const limpo = texto.replace(/\s+/g, ' ').trim();
  return limpo.length > max ? `${limpo.slice(0, max - 1)}…` : limpo;
}

function textoVeiculo(veiculo: EntradaResumoPassagem['veiculo']): string | null {
  if (!veiculo) return null;
  if (typeof veiculo === 'string') return umaLinha(veiculo, 120) || null;
  const partes: string[] = [];
  const placa = umaLinha(veiculo.placa ?? veiculo.placaNormalizada ?? '', 12);
  if (placa) partes.push(placa);
  const modelo = [veiculo.marca, veiculo.modelo]
    .map((p) => (p ? umaLinha(p, 40) : ''))
    .filter(Boolean)
    .join(' ');
  if (modelo) partes.push(veiculo.ano ? `${modelo} ${veiculo.ano}` : modelo);
  return partes.length ? partes.join(' · ') : null;
}

/**
 * Rascunho editável da passagem: até 3 linhas (contexto · resumo salvo ·
 * pendente). Sem nenhuma fonte, devolve '' — o campo fica vazio e editável, e
 * delegar sem texto passa pela confirmação explícita.
 */
export function montarResumoPassagem(entrada: EntradaResumoPassagem): string {
  const linhas: string[] = [];

  const contexto: string[] = [];
  const departamento = entrada.departamentoAtual ? umaLinha(entrada.departamentoAtual, 60) : '';
  if (departamento) contexto.push(`Departamento: ${departamento}`);
  const veiculo = textoVeiculo(entrada.veiculo);
  if (veiculo) contexto.push(veiculo);
  const etiquetas = (entrada.conversa?.etiquetas ?? []).map((e) => umaLinha(e, 40)).filter(Boolean);
  if (etiquetas.length) contexto.push(`Etiquetas: ${etiquetas.join(', ')}`);
  if (contexto.length) linhas.push(contexto.join(' · '));

  const ultimoResumo = entrada.ultimoResumo ? umaLinha(entrada.ultimoResumo, 280) : '';
  if (ultimoResumo) linhas.push(ultimoResumo);

  const pendente = entrada.pendente ? umaLinha(entrada.pendente, 180) : '';
  if (pendente) linhas.push(`Pendente: ${pendente}`);

  return linhas.slice(0, 3).join('\n');
}

/** Mensagem mínima de conversa para achar a pendência (ver `ultimaPerguntaSemResposta`). */
export interface MensagemParaPassagem {
  fromMe?: boolean;
  text?: string;
  timestamp?: string;
}

/**
 * Última fala do cliente ainda sem resposta: a última mensagem recebida com
 * texto depois da última nossa. Sem texto ou já respondida → null.
 */
export function ultimaPerguntaSemResposta(mensagens: readonly MensagemParaPassagem[]): string | null {
  let ultimaNossa = -1;
  let ultimaDoCliente = -1;
  mensagens.forEach((m, i) => {
    if (m.fromMe) ultimaNossa = i;
    else if (m.text?.trim()) ultimaDoCliente = i;
  });
  if (ultimaDoCliente < 0 || ultimaDoCliente < ultimaNossa) return null;
  const texto = mensagens[ultimaDoCliente]?.text?.trim() ?? '';
  return texto || null;
}

export interface DelegacaoPassagem {
  resumo?: string;
  /** Legado: nota livre anterior à F8, aceita como resumo pela rota. */
  nota?: string;
  motivo?: string;
  confirmadoSemResumo?: boolean;
}

/** Resumo efetivo de uma delegação: o estruturado, ou a nota legada como ponte. */
export function resumoEfetivoDelegacao(d: DelegacaoPassagem): string | undefined {
  const resumo = d.resumo?.trim() || d.nota?.trim() || undefined;
  return resumo ? resumo.slice(0, MAX_RESUMO_PASSAGEM) : undefined;
}

export function motivoEfetivoDelegacao(d: DelegacaoPassagem): string | undefined {
  const motivo = d.motivo?.trim() || undefined;
  return motivo ? motivo.slice(0, MAX_MOTIVO_PASSAGEM) : undefined;
}

/**
 * A regra do ato: delegar sem resumo só vale com confirmação explícita.
 * Devolve a mensagem do erro (400 da rota / pergunta da UI) ou null.
 */
export function erroDelegacaoSemResumo(d: DelegacaoPassagem): string | null {
  if (resumoEfetivoDelegacao(d)) return null;
  if (d.confirmadoSemResumo === true) return null;
  return MSG_DELEGAR_SEM_RESUMO;
}

/** Nota interna gravada na conversa: `[Delegação · motivo] resumo`. */
export function textoNotaDelegacao(d: DelegacaoPassagem): string | null {
  const resumo = resumoEfetivoDelegacao(d);
  if (!resumo) return null;
  const motivo = motivoEfetivoDelegacao(d);
  return motivo ? `[Delegação · ${motivo}] ${resumo}` : `[Delegação] ${resumo}`;
}

/** Texto da notificação interna de quem recebe a conversa. */
export function textoNotificacaoDelegacao(d: DelegacaoPassagem): string {
  const resumo = resumoEfetivoDelegacao(d);
  if (!resumo) return 'Delegou uma conversa para você';
  const motivo = motivoEfetivoDelegacao(d);
  return motivo ? `Delegou conversa (${motivo}): ${resumo}` : `Delegou conversa: ${resumo}`;
}

/** Resumo gravado no round-robin automático (isento da confirmação). */
export function resumoRoundRobin(departamentoNome: string): string {
  return `Atribuída automaticamente pelo round-robin de ${departamentoNome}`;
}

/**
 * O card da passagem é de quem RECEBEU a conversa: quem delegou (ou um terceiro
 * olhando) não precisa dele. Sem `eu` informado ou sem `para` no evento, mantém
 * o comportamento de mostrar (compatibilidade com eventos antigos).
 */
export function passagemVisivelPara(
  evento: { para?: string | null },
  eu: string | null | undefined,
): boolean {
  return !eu || !evento.para || evento.para === eu;
}

export interface EventoDelegacaoPassagem {
  ts: string;
  tipo: string;
  para?: string | null;
  resumo?: string;
  nota?: string;
}

/**
 * Última delegação da lista (ordem cronológica). Sem texto, o card some —
 * uma delegação nova sem resumo não reaproveita passagem antiga.
 */
export function ultimaPassagemComTexto(
  eventos: ReadonlyArray<EventoDelegacaoPassagem>,
): EventoDelegacaoPassagem | null {
  const ultimaDelegacao = [...eventos].reverse().find((e) => e.tipo === 'delegar');
  if (!ultimaDelegacao) return null;
  const temTexto = Boolean(ultimaDelegacao.resumo?.trim() || ultimaDelegacao.nota?.trim());
  return temTexto ? ultimaDelegacao : null;
}
