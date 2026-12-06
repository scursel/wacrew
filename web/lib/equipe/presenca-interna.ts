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
