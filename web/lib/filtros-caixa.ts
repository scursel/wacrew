import { VISTAS_FILA, tipoPadrao, vistaSalva, type DadosFila, type VistaFila, type FiltroTipoConversa, type OrdenacaoFila } from './caixa';

export const atalhosFila = ['todas', 'fila', 'esperando', 'nao_lidas', 'minhas'] as const;
export type AtalhoFila = (typeof atalhosFila)[number];

export interface FiltrosFila {
  vista: VistaFila;
  tipo: FiltroTipoConversa;
  etiquetas: string[];
  ordenacao: OrdenacaoFila;
  departamento: string;
  linha: string;
}

export const nomesVistas: Record<VistaFila, string> = {
  fila: 'Fila', esperando: 'Esperando', nao_lidas: 'Não lidas', minhas: 'Minhas',
  departamento: 'Departamento', ia: 'Com a IA', adiadas: 'Adiadas', resolvidas: 'Resolvidas', todas: 'Todas',
};
export const tiposConversa = { todos: 'Todos', dm: 'Diretas', grupo: 'Grupos' };
export const ordenacoes = { recente: 'Mais recentes', espera: 'Maior espera', nome: 'Nome de A a Z' };

export function vistasDisponiveis(dono: boolean): VistaFila[] {
  return [...atalhosFila, ...VISTAS_FILA.filter((v) => !atalho(v) && vistaSalva(v, dono))];
}

export function atalho(vista: VistaFila): vista is AtalhoFila {
  return atalhosFila.some((v) => v === vista);
}

// Essas três vistas têm prioridade própria em montarFila.
export function podeOrdenar(vista: VistaFila) {
  return vista !== 'fila' && vista !== 'esperando' && vista !== 'ia';
}

export function semFiltros(vista: VistaFila = 'todas', departamento = ''): FiltrosFila {
  return { vista, tipo: tipoPadrao(vista), etiquetas: [], ordenacao: 'recente', departamento, linha: 'todas' };
}

export function trocarVista(s: FiltrosFila, vista: VistaFila): FiltrosFila {
  const tipo = vista === 'todas' || s.tipo === tipoPadrao(s.vista) ? tipoPadrao(vista) : s.tipo;
  return { ...s, vista, tipo, ordenacao: podeOrdenar(vista) ? s.ordenacao : 'recente' };
}

export function filtrosAtivos(
  s: FiltrosFila,
  padrao: FiltrosFila,
  departamentos: DadosFila['departamentos'],
  linhas: NonNullable<DadosFila['linhas']>,
) {
  const itens: { rotulo: string; remover: Partial<FiltrosFila> }[] = [];
  if (!atalho(s.vista)) {
    const rotulo = s.vista === 'departamento'
      ? departamentos.find((d) => d.id === s.departamento)?.nome || 'Meus departamentos'
      : nomesVistas[s.vista];
    const tipo = s.tipo === 'todos' ? padrao.tipo : s.tipo;
    itens.push({ rotulo, remover: { vista: padrao.vista, tipo, ordenacao: 'recente' } });
  }
  if (linhas.length > 1 && s.linha !== 'todas') {
    const nome = linhas.find((l) => l.id === s.linha)?.rotulo || s.linha;
    itens.push({ rotulo: `Linha ${nome}`, remover: { linha: 'todas' } });
  }
  if (s.tipo !== tipoPadrao(s.vista)) itens.push({ rotulo: tiposConversa[s.tipo], remover: { tipo: tipoPadrao(s.vista) } });
  if (podeOrdenar(s.vista) && s.ordenacao !== 'recente') {
    itens.push({ rotulo: ordenacoes[s.ordenacao], remover: { ordenacao: 'recente' } });
  }
  for (const t of s.etiquetas) {
    itens.push({ rotulo: `#${t}`, remover: { etiquetas: s.etiquetas.filter((outro) => outro !== t) } });
  }
  return itens;
}
