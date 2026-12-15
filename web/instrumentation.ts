/**
 * Roda uma vez no boot do servidor Next. Grava o corte de ativação de "mensagem
 * nova em pendências" (`.triage-baseline.json`), idempotente. Fora do runtime
 * node e durante `next build` não faz nada (não grava baseline no build local).
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== 'nodejs' || process.env.NEXT_PHASE === 'phase-production-build') return;
  const { garantirBaseline } = await import('@/lib/triage-baseline');
  await garantirBaseline().catch((e) => console.warn('[baseline]', e));
}
