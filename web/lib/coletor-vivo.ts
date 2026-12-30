import { readStatus } from './config';
import { controlUrlDaLinha } from './paths';

const healthCache = new Map<string, { em: number; vivo: boolean }>();
const HEALTH_TTL_MS = 2000;

async function coletorVivo(linhaId: string): Promise<boolean> {
  const agora = Date.now();
  const cacheado = healthCache.get(linhaId);
  if (cacheado && agora - cacheado.em < HEALTH_TTL_MS) return cacheado.vivo;
  let vivo = false;
  try {
    const res = await fetch(`${controlUrlDaLinha(linhaId)}/health`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(1000),
    });
    vivo = res.ok;
  } catch {
    vivo = false;
  }
  healthCache.set(linhaId, { em: agora, vivo });
  return vivo;
}

/** Status gravado pelo coletor, conferido com o processo: sem ele no ar, o "open" do arquivo é velho. */
export async function statusConferido(linhaId: string) {
  const [status, vivo] = await Promise.all([readStatus(linhaId), coletorVivo(linhaId)]);
  return vivo ? status : { ...status, connection: 'offline' as const, qr: null, pairingCode: null };
}
