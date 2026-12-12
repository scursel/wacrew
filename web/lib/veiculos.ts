/**
 * Veículos do cliente (Ficha do veículo): regras puras sobre a lista guardada
 * no contato do CRM. Sem `node:*` — servidor e navegador usam o mesmo código.
 * A escrita (com validação dura) mora em `contatos-crm.ts`.
 */
import { formatarPlaca, parecePlaca, placaCasa } from './placa';

export interface ServicoVeiculo {
  data?: string;
  km?: number;
}

export interface Veiculo {
  id: string;
  /** Só [A-Z0-9]; chave de busca. Vazio quando o balcão não cadastrou a placa. */
  placaNormalizada: string;
  marca?: string;
  modelo: string;
  ano?: number;
  motor?: string;
  kmAtual?: number;
  /** ISO date da leitura do km. */
  kmEm?: string;
  /** Ex.: "205/55 R16 91V" (como digitado). */
  medidaPneu?: string;
  ultimoOleo?: ServicoVeiculo;
  ultimaRevisao?: ServicoVeiculo;
  proximo?: { servico: string; data?: string; km?: number };
  principal?: boolean;
  /** Texto livre de `camposCustom.veiculo` migrado, nunca apagado em silêncio. */
  legadoTexto?: string;
  atualizadoEm: string;
}

/** O pedaço do contato que as regras leem (estrutural, sem importar o CRM). */
export interface ContatoComVeiculos {
  veiculos?: Veiculo[];
  camposCustom?: Record<string, string>;
  atualizadoEm?: string;
}

/**
 * Veículos que a tela mostra. Lista estruturada vazia com texto legado em
 * `camposCustom.veiculo` vira um veículo sintético (modelo = o texto, placa
 * extraída se houver) — leitura preguiçosa, nunca destrutiva: o campo legado
 * continua no arquivo até o dono limpar manualmente.
 */
export function veiculosEfetivos(contato: ContatoComVeiculos | null | undefined): Veiculo[] {
  if (!contato) return [];
  if (contato.veiculos && contato.veiculos.length > 0) return contato.veiculos;
  const legado = contato.camposCustom?.veiculo?.trim() ?? '';
  if (!legado) return [];
  return [
    {
      id: 'legado',
      placaNormalizada: parecePlaca(legado),
      modelo: legado,
      legadoTexto: legado,
      atualizadoEm: contato.atualizadoEm ?? '',
    },
  ];
}

/** O veículo marcado principal; sem marca, o primeiro da lista. */
export function veiculoPrincipal(veiculos: readonly Veiculo[]): Veiculo | null {
  return veiculos.find((v) => v.principal) ?? veiculos[0] ?? null;
}

export interface ResultadoBuscaPlaca {
  /** Id do contato no CRM (a chave da conversa). */
  id: string;
  nome: string;
  veiculo: Veiculo;
}

/**
 * Contatos cujos veículos têm placa casando com a consulta (normalizada,
 * parcial). Consulta com menos de 3 caracteres alfanuméricos não busca.
 */
export function buscarPorPlaca(
  contatos: ReadonlyArray<{ id: string; nome: string; veiculos?: Veiculo[]; camposCustom?: Record<string, string>; atualizadoEm?: string }>,
  consulta: string,
): ResultadoBuscaPlaca[] {
  const q = consulta.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  if (q.length < 3) return [];
  const out: ResultadoBuscaPlaca[] = [];
  for (const c of contatos) {
    for (const v of veiculosEfetivos(c)) {
      // Casa as duas grafias: antiga e Mercosul são o mesmo carro.
      if (v.placaNormalizada && placaCasa(q, v.placaNormalizada)) {
        out.push({ id: c.id, nome: c.nome, veiculo: v });
      }
    }
  }
  return out;
}

function dataCurta(iso: string | undefined): string {
  if (!iso || !/^\d{4}-\d{2}-\d{2}/.test(iso)) return '';
  const [, ano, mes, dia] = iso.match(/^(\d{4})-(\d{2})-(\d{2})/) as RegExpMatchArray;
  return `${dia}/${mes}/${ano}`;
}

function milhar(n: number): string {
  return new Intl.NumberFormat('pt-BR').format(n);
}

/**
 * Variáveis {{veiculo}} {{placa}} {{medida_pneu}} {{proxima_revisao}} a partir
 * do veículo principal. Sem veículo/sem campo, string vazia (a interpolação
 * já trata slot vazio; os textos do pack são escritos para sobreviver a ele).
 */
export function variaveisDeResposta(veiculos: readonly Veiculo[]): {
  veiculo: string;
  placa: string;
  medida_pneu: string;
  proxima_revisao: string;
} {
  const v = veiculoPrincipal(veiculos);
  if (!v) return { veiculo: '', placa: '', medida_pneu: '', proxima_revisao: '' };
  const partes: string[] = [];
  if (v.proximo?.servico) partes.push(v.proximo.servico);
  const d = dataCurta(v.proximo?.data);
  if (d) partes.push(`em ${d}`);
  if (v.proximo?.km) partes.push(`aos ${milhar(v.proximo.km)} km`);
  return {
    veiculo: v.modelo.trim(),
    placa: v.placaNormalizada ? formatarPlaca(v.placaNormalizada) : '',
    medida_pneu: v.medidaPneu?.trim() ?? '',
    proxima_revisao: partes.join(' '),
  };
}
