import { diaBrt } from './agenda-semana';

/**
 * Valida o `data` do `resumo_do_dia`: YYYY-MM-DD de uma data que existe de fato.
 * Devolve o próprio valor, ou lança um erro com a mensagem a mostrar ao cliente MCP.
 */
export function validarDataDia(data: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(data);
  const valida = m !== null && (() => {
    const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
    return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]);
  })();
  if (!valida) throw new Error(`data inválida "${data}": use YYYY-MM-DD (ex: 2026-12-07)`);
  return data;
}

/** Dia (YYYY-MM-DD) em Brasília de uma mensagem, a partir do timestamp ISO em UTC. */
export function diaBrtDaMensagem(timestamp: string): string {
  return diaBrt(Date.parse(timestamp));
}

/** Mensagens cujo dia em Brasília é `dia`. */
export function mensagensDoDiaBrt<T extends { timestamp: string }>(msgs: T[], dia: string): T[] {
  return msgs.filter((m) => diaBrtDaMensagem(m.timestamp) === dia);
}
