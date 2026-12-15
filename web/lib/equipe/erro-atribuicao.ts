/**
 * Erro de uma ação de atribuição como o cliente o mostra: nunca um "falha" mudo.
 * A rota devolve `{ error }` em linguagem da loja (ex.: 409 "Esta conversa já está
 * com Fulano"); aqui só se interpreta a resposta — sem DOM, sem rede.
 */
export class ErroAtribuicao extends Error {
  readonly status: number;
  /** Atribuição persistida que a rota devolveu junto do erro (ex.: o 409 do "assumir" ocupado): reconciliar com ela, sem presumir a mudança. */
  readonly atribuicao?: unknown;
  constructor(mensagem: string, status: number, atribuicao?: unknown) {
    super(mensagem);
    this.name = 'ErroAtribuicao';
    this.status = status;
    this.atribuicao = atribuicao;
  }
}

/** Erro a mostrar para uma resposta da rota de atribuição, ou null quando ela aplicou. */
export function erroDaRespostaAtribuicao(status: number, data: unknown): ErroAtribuicao | null {
  const corpo = data && typeof data === 'object' ? (data as { ok?: unknown; error?: unknown; atribuicao?: unknown }) : null;
  if (status >= 200 && status < 300 && corpo?.ok === true) return null;
  const doServidor = typeof corpo?.error === 'string' && corpo.error.trim() ? corpo.error : null;
  const mensagem =
    doServidor ??
    (status === 409 ? 'Esta conversa já está com outra pessoa.' : 'Não foi possível salvar. Tente de novo.');
  return new ErroAtribuicao(mensagem, status, corpo?.atribuicao);
}

/** Mensagem de um erro qualquer já capturado, com o texto de reserva de quem chamou. */
export function mensagemDeErro(erro: unknown, reserva: string): string {
  return erro instanceof Error && erro.message.trim() ? erro.message : reserva;
}
