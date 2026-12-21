/**
 * Resposta do operador pelo próprio WhatsApp (celular ou web) resolve a conversa
 * no painel, como o botão Resolver: corte na hora da resposta e responsável solto.
 *
 * Espera o operador parar de escrever (rajada de balões) e resolve uma vez, com o
 * corte no último balão: o painel reabre a conversa por qualquer mensagem depois
 * do corte, inclusive a dele. Não resolve se o cliente escreveu depois (ou no mesmo
 * segundo), nem se o corte gravado no painel já cobre a resposta (resolvido à mão
 * ou antes de um reinício). O corte nunca passa da hora do coletor: o timestamp do
 * eco vem do relógio do aparelho, e um corte no futuro esconderia o cliente.
 *
 * Quem grava é o painel (`POST /api/triage`, `resolved`): o `.triage.json` só tem
 * escrita serializada dentro do processo do painel.
 */

const ESPERA_PADRAO_MS = 60_000;

/** A resposta é a última palavra da conversa e o corte gravado ainda não chega nela. */
export function deveResolver(
  ultimoInboundMs: number,
  respostaMs: number,
  corteMs: number,
): boolean {
  return ultimoInboundMs < respostaMs && corteMs < respostaMs;
}

export interface DepsResolverResposta {
  /** Última mensagem recebida na conversa (ms); 0 = nenhuma conhecida. */
  ultimoInboundMs(slug: string): Promise<number>;
  /** Corte `resolved` gravado no painel para a conversa (ms); 0 = sem corte. */
  corteAtualMs(slug: string): Promise<number>;
  /** Resolve a conversa com o corte em `iso`. Lança em falha. */
  resolver(slug: string, iso: string): Promise<void>;
  /** Silêncio do operador antes de resolver. */
  esperaMs?: number;
  aoFalhar?: (err: unknown, slug: string) => void;
}

export class ResolverRespostaManual {
  private readonly pendentes = new Map<
    string,
    { em: number; timer: ReturnType<typeof setTimeout> }
  >();

  constructor(private readonly deps: DepsResolverResposta) {}

  /** Operador respondeu pelo celular ou pela web. */
  aoResponder(slug: string, em: Date): void {
    const anterior = this.pendentes.get(slug);
    if (anterior) clearTimeout(anterior.timer);
    const emMs = Math.max(Math.min(em.getTime(), Date.now()), anterior?.em ?? 0);
    const timer = setTimeout(
      () => void this.disparar(slug),
      this.deps.esperaMs ?? ESPERA_PADRAO_MS,
    );
    timer.unref?.();
    this.pendentes.set(slug, { em: emMs, timer });
  }

  parar(): void {
    for (const { timer } of this.pendentes.values()) clearTimeout(timer);
    this.pendentes.clear();
  }

  private async disparar(slug: string): Promise<void> {
    const pendente = this.pendentes.get(slug);
    if (!pendente) return;
    this.pendentes.delete(slug);
    try {
      const [inbound, corte] = await Promise.all([
        this.deps.ultimoInboundMs(slug),
        this.deps.corteAtualMs(slug),
      ]);
      if (!deveResolver(inbound, pendente.em, corte)) return;
      await this.deps.resolver(slug, new Date(pendente.em).toISOString());
    } catch (err) {
      this.deps.aoFalhar?.(err, slug);
    }
  }
}

/** Resolver do painel local (mesma rota do botão Resolver), autenticado como dono. */
export function resolverViaPainel(opts: {
  porta: number;
  usuario?: string;
  senha?: string;
  /** Chave da conversa no painel (multi-linha: `<linha>--<slug>`). */
  chave: (slug: string) => string;
  fetchFn?: typeof fetch;
}): (slug: string, iso: string) => Promise<void> {
  const fetchFn = opts.fetchFn ?? fetch;
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (opts.usuario && opts.senha) {
    headers.Authorization = `Basic ${Buffer.from(`${opts.usuario}:${opts.senha}`).toString('base64')}`;
  }
  return async (slug, iso) => {
    const res = await fetchFn(`http://127.0.0.1:${opts.porta}/api/triage`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ action: 'resolved', slug: opts.chave(slug), value: iso }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`painel respondeu HTTP ${res.status} ao resolver`);
  };
}
