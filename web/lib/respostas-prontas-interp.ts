export interface RespostaPronta {
  id: string;
  atalho: string;
  titulo: string;
  texto: string;
  /** Departamento dono da resposta; null/ausente = visível a todos. */
  departamentoId?: string | null;
  /** Nome do departamento resolvido na borda (para mostrar no dropdown/lista). */
  departamentoNome?: string;
  /** Veio do pack inicial de autocenter (semeadura de 1 clique). */
  packOrigem?: 'autocenter';
}

/**
 * Substitui {{nome}}, {{atendente}}, {{departamento}}, {{veiculo}}, {{placa}},
 * {{medida_pneu}} e {{proxima_revisao}} (case-insensitive). Variável ausente
 * ou sem informação vira string vazia.
 */
export function interpolarResposta(
  texto: string,
  vars: {
    nome?: string;
    atendente?: string;
    departamento?: string;
    veiculo?: string;
    placa?: string;
    medida_pneu?: string;
    proxima_revisao?: string;
  },
): string {
  const map: Record<string, string> = {
    nome: (vars.nome ?? '').trim(),
    atendente: (vars.atendente ?? '').trim(),
    departamento: (vars.departamento ?? '').trim(),
    veiculo: (vars.veiculo ?? '').trim(),
    placa: (vars.placa ?? '').trim(),
    medida_pneu: (vars.medida_pneu ?? '').trim(),
    proxima_revisao: (vars.proxima_revisao ?? '').trim(),
  };
  return texto.replace(
    /\{\{\s*(nome|atendente|departamento|veiculo|placa|medida_pneu|proxima_revisao)\s*\}\}/gi,
    (_, key: string) => map[key.toLowerCase()] ?? '',
  );
}
