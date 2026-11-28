import type { SlaBand } from '@/lib/sla';

/** Subconjunto de campos usados nos contadores do header (evita puxar `escritorio-estado` no client). */
export interface ClienteParaContador {
  slug: string;
  canonico?: string;
  aguardando: boolean;
  band: SlaBand | null;
  emDesenvolvimento: boolean;
  dmsAguardando?: number;
  statusConversa?: string | null;
  visivelAutocenter?: boolean;
}

export interface ContadoresEscritorio {
  total: number;
  urgentes: number;
  aguardando: number;
  emDia: number;
  mesasOcupadas: number;
  mesasVazias: number;
}

function baseClientesAutocenter(
  clientesAutocenter: ClienteParaContador[],
  saindoCanonico: string[],
): ClienteParaContador[] {
  const saindo = new Set(saindoCanonico);
  return clientesAutocenter.filter((c) => {
    const chave = c.canonico || c.slug;
    if (c.statusConversa === 'resolvida' && !saindo.has(chave)) return false;
    if (c.visivelAutocenter === false && !saindo.has(chave)) return false;
    return true;
  });
}

/** Contadores do header — mesma base de clientes que alimenta as mesas (sem filtro SLA/busca). */
export function computeContadoresEscritorio(opts: {
  tema: 'saas' | 'autocenter';
  escopo: 'em_dev' | 'todos';
  clientes: ClienteParaContador[];
  clientesAutocenter: ClienteParaContador[];
  saindoCanonico: string[];
  clientesVisiveisCount: number;
  totalMesas: number;
}): ContadoresEscritorio {
  const base =
    opts.tema === 'autocenter'
      ? baseClientesAutocenter(opts.clientesAutocenter, opts.saindoCanonico)
      : opts.escopo === 'em_dev'
        ? opts.clientes.filter((c) => c.emDesenvolvimento)
        : opts.clientes;

  const urgentes = base.filter(
    (c) => c.aguardando && (c.band === 'hot' || c.band === 'warm'),
  ).length;
  const aguardando = base.filter((c) => c.aguardando || (c.dmsAguardando ?? 0) > 0).length;
  const emDia = Math.max(0, base.length - aguardando);
  const mesasOcupadas = Math.min(opts.totalMesas, opts.clientesVisiveisCount);
  const mesasVazias = Math.max(0, opts.totalMesas - mesasOcupadas);

  return { total: base.length, urgentes, aguardando, emDia, mesasOcupadas, mesasVazias };
}

export function chaveClienteNotificacao(
  c: Pick<ClienteParaContador, 'slug' | 'canonico'>,
  tema: 'saas' | 'autocenter',
): string {
  return tema === 'autocenter' ? c.canonico || c.slug : c.slug;
}