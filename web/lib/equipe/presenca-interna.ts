export type EstadoPresencaInterna = 'vendo' | 'digitando' | 'saindo';

export interface PresencaAgente {
  login: string;
  nome: string;
  estado: 'vendo' | 'digitando';
  atualizadoEm: number;
}

const TTL_MS = 15_000;
const salas = new Map<string, Map<string, PresencaAgente>>();
let ultimaLimpezaMs = 0;

function limparSalasExpiradas(agoraMs: number): void {
  if (agoraMs - ultimaLimpezaMs < TTL_MS) return;
  ultimaLimpezaMs = agoraMs;
  for (const [slug, sala] of salas.entries()) {
    for (const [k, v] of sala.entries()) {
      if (agoraMs - v.atualizadoEm > TTL_MS) sala.delete(k);
    }
    if (sala.size === 0) salas.delete(slug);
  }
}

export function atualizarPresencaInterna(
  slug: string,
  user: { login: string; nome: string },
  estado: EstadoPresencaInterna,
  agoraMs: number = Date.now(),
): PresencaAgente[] {
  limparSalasExpiradas(agoraMs);
  let sala = salas.get(slug);
  if (!sala) {
    sala = new Map();
    salas.set(slug, sala);
  }
  if (estado === 'saindo') {
    sala.delete(user.login);
  } else {
    sala.set(user.login, {
      login: user.login,
      nome: user.nome,
      estado,
      atualizadoEm: agoraMs,
    });
  }

  for (const [k, v] of sala.entries()) {
    if (agoraMs - v.atualizadoEm > TTL_MS) sala.delete(k);
  }
  if (sala.size === 0) salas.delete(slug);

  const outros: PresencaAgente[] = [];
  for (const v of sala.values()) {
    if (v.login !== user.login) outros.push(v);
  }
  return outros;
}

export function limparPresencaInterna(): void {
  salas.clear();
  ultimaLimpezaMs = 0;
}

/**
 * Quem mais está nesta conversa agora, sem registrar presença nova: o selo do
 * cabeçalho lê daqui (o heartbeat de quem está olhando é o do Timeline).
 * Entrada vencida (> TTL) some, como na escrita.
 */
export function lerPresencaInterna(
  slug: string,
  loginExcluir?: string,
  agoraMs: number = Date.now(),
): PresencaAgente[] {
  limparSalasExpiradas(agoraMs);
  const sala = salas.get(slug);
  if (!sala) return [];
  const outros: PresencaAgente[] = [];
  for (const v of sala.values()) {
    if (agoraMs - v.atualizadoEm > TTL_MS) sala.delete(v.login);
    else if (v.login !== loginExcluir) outros.push(v);
  }
  if (sala.size === 0) salas.delete(slug);
  return outros;
}

/** "Ana e Bruno estão nesta conversa agora" / "Ana está digitando" — frase do selo do cabeçalho. */
export function textoPresencaCabecalho(agentes: PresencaAgente[]): string | null {
  if (!agentes.length) return null;
  const juntar = (nomes: string[]) =>
    nomes.length <= 1 ? (nomes[0] ?? '') : `${nomes.slice(0, -1).join(', ')} e ${nomes[nomes.length - 1]}`;
  const digitando = agentes.filter((a) => a.estado === 'digitando').map((a) => a.nome);
  if (digitando.length) {
    return `${juntar(digitando)} ${digitando.length === 1 ? 'está' : 'estão'} digitando nesta conversa agora`;
  }
  const nomes = agentes.map((a) => a.nome);
  return `${juntar(nomes)} ${nomes.length === 1 ? 'está' : 'estão'} nesta conversa agora`;
}
