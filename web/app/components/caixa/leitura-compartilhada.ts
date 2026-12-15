/**
 * Leitura GET compartilhada por sessão + URL (etapa 3 do plano de latência):
 * montagens simultâneas (Timeline + card da passagem, ficha + veículos)
 * dividem a mesma requisição em voo, e o resultado fica 10 s em cache para
 * a remount logo em seguida. Mutação chama `invalidarLeituras` do prefixo.
 * Resultado obsoleto de outra conversa não vaza: quem chama guarda o próprio
 * slug (alive/ref) como antes — aqui só se divide transporte.
 */
const emVoo = new Map<string, Promise<unknown>>();
const cache = new Map<string, { em: number; valor: unknown }>();

export function invalidarLeituras(prefixo?: string): void {
  for (const chave of [...cache.keys()]) {
    if (!prefixo || chave.startsWith(prefixo)) cache.delete(chave);
  }
  for (const chave of [...emVoo.keys()]) {
    if (!prefixo || chave.startsWith(prefixo)) emVoo.delete(chave);
  }
}

export async function lerJsonCompartilhado<T>(
  url: string,
  opts?: { ttlMs?: number; forcar?: boolean },
): Promise<T | null> {
  const ttl = opts?.ttlMs ?? 10_000;
  if (!opts?.forcar) {
    const hit = cache.get(url);
    if (hit && Date.now() - hit.em < ttl) return hit.valor as T;
    const voo = emVoo.get(url);
    if (voo) return voo as Promise<T>;
  }
  const p = (async () => {
    const r = await fetch(url, { cache: "no-store" });
    if (!r.ok) return null;
    return (await r.json()) as T;
  })();
  emVoo.set(url, p);
  try {
    const valor = await p;
    if (valor !== null) cache.set(url, { em: Date.now(), valor });
    return valor as T;
  } finally {
    if (emVoo.get(url) === p) emVoo.delete(url);
  }
}
