/**
 * Pack inicial de respostas prontas para autocenter (semeadura de 1 clique) e
 * as etiquetas de serviço padrão. Separado do armazenamento (`respostas-prontas.ts`):
 * este módulo é dado + planejamento puro, sem disco.
 *
 * Textos escritos para sobreviverem com o slot vazio: placa/veículo só aparecem
 * como campos ("Veículo: …") onde a frase continua natural sem o valor, e
 * nenhum texto inventa preço, endereço ou prazo de software.
 */
import type { RespostaPronta } from './respostas-prontas-interp';

export interface ItemPack {
  atalho: string;
  titulo: string;
  texto: string;
  /** Nome do departamento dono; resolvido para id na semeadura. null = todos. */
  departamentoNome: string | null;
}

/** Etiquetas de serviço semeadas no triage (sem acento, como o filtro da Caixa). */
export const ETIQUETAS_SERVICO: string[] = [
  'pneu',
  'alinhamento',
  'balanceamento',
  'freios',
  'suspensao',
  'oleo-revisao',
  'peca-orcamento',
  'status-os',
  'financeiro',
  'pos-venda',
];

export const PACK_AUTOCENTER: ItemPack[] = [
  {
    atalho: 'bom-dia',
    titulo: 'Boas-vindas',
    departamentoNome: 'Recepção',
    texto:
      'Olá, {{nome}}! Aqui é {{atendente}}, do atendimento. Me conta o que você precisa hoje — pneu, revisão, freio, orçamento — que eu já te passo o caminho.',
  },
  {
    atalho: 'horario',
    titulo: 'Horário da loja',
    departamentoNome: 'Recepção',
    texto:
      'Nosso horário de atendimento é de segunda a sábado, das 8h às 18h. Fora desse horário a sua mensagem fica aqui com a gente e respondemos na próxima abertura.',
  },
  {
    atalho: 'onde-fica',
    titulo: 'Onde fica a loja',
    departamentoNome: 'Recepção',
    texto:
      'A gente te atende aqui no balcão mesmo. Me manda seu bairro que eu te passo a localização certinha e o melhor horário para chegar sem fila.',
  },
  {
    atalho: 'agendar',
    titulo: 'Agendar um horário',
    departamentoNome: 'Recepção',
    texto:
      'Quer que eu agende um horário para você? Me diz o dia e o período que prefere (manhã ou tarde) e o que precisa fazer no carro, que eu já deixo reservado.',
  },
  {
    atalho: 'preco-pneu',
    titulo: 'Preço de pneu pela medida',
    departamentoNome: 'Vendas',
    texto:
      'Consigo cotar para você na hora. Me manda a medida do pneu que está no seu carro (ex.: 205/55 R16) e a quantidade, que eu já te passo o valor. A troca aqui já sai com montagem e balanceamento inclusos.',
  },
  {
    atalho: 'orcamento-pneu',
    titulo: 'Orçamento de pneus',
    departamentoNome: 'Vendas',
    texto:
      'Perfeito. Com a medida {{medida_pneu}} eu monto o orçamento dos pneus para você — me confirma se a medida é essa e quantos pneus quer trocar (um, o par ou os quatro), que já te mando o valor com a montagem inclusa.',
  },
  {
    atalho: 'orcamento-peca',
    titulo: 'Orçamento de peça',
    departamentoNome: 'Vendas',
    texto:
      'Te passo o orçamento da peça com a mão de obra separada, sem surpresa. Se já tiver uma foto da peça ou da etiqueta dela, me manda aqui que confiro a aplicação no seu carro antes de fechar o valor.',
  },
  {
    atalho: 'status-carro',
    titulo: 'Status do carro',
    departamentoNome: 'Oficina',
    texto:
      'Oi, {{nome}}! Segue o resumo do seu atendimento:\nVeículo: {{veiculo}}\nPlaca: {{placa}}\nQualquer novidade eu te aviso por aqui assim que sair da avaliação.',
  },
  {
    atalho: 'carro-pronto',
    titulo: 'Carro pronto para retirada',
    departamentoNome: 'Oficina',
    texto:
      'Boa notícia: seu carro está pronto para retirada. Se quiser, me confirma um horário que a gente já deixa tudo separado para você não esperar no balcão.',
  },
  {
    atalho: 'peca-caminho',
    titulo: 'Peça a caminho',
    departamentoNome: 'Oficina',
    texto:
      'A peça do seu carro já está a caminho da loja. Assim que ela chegar e a troca for concluída, eu te aviso aqui com o horário para retirada.',
  },
  {
    atalho: 'pagamento',
    titulo: 'Formas de pagamento',
    departamentoNome: 'Financeiro',
    texto:
      'Aceitamos pix, cartão de crédito e débito. Sobre parcelamento, confiro o valor final do seu serviço e já te confirmo aqui quantas vezes fica — sem taxa surpresa.',
  },
  {
    atalho: 'followup-orcamento',
    titulo: 'Acompanhar orçamento enviado',
    departamentoNome: 'Vendas',
    texto:
      'Passando por aqui: conseguiu ver o orçamento que te mandei? Se o valor ou qualquer item não ficou claro, me chama que eu explico linha a linha — sem pressa nenhuma.',
  },
  {
    atalho: 'pos-venda',
    titulo: 'Pós-venda',
    departamentoNome: 'Recepção',
    texto:
      'Como ficou o carro depois do serviço? Se aparecer qualquer ruído ou dúvida, me chama por aqui que a gente confere para você.',
  },
  {
    atalho: 'csat',
    titulo: 'Pedir avaliação',
    departamentoNome: 'Recepção',
    texto:
      'Como foi o atendimento? Responde com uma nota de 1 a 5 por aqui. Se quiser, conta o motivo.',
  },
];

function normalizarNome(s: string): string {
  return s
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLocaleLowerCase('pt-BR')
    .trim();
}

export interface PlanejamentoSemeadura {
  /** Itens novos já com id e departamento resolvido, prontos para gravar. */
  inserir: RespostaPronta[];
  /** Quantos itens ficaram sem departamento (nome não encontrado) — visíveis a todos. */
  semDepartamento: number;
}

/**
 * Planeja a semeadura sem tocar no disco: item com atalho já existente é
 * pulado (nunca sobrescreve o que o dono editou); departamento é resolvido
 * pelo nome (comparação sem acento/caixa) e, não achado, o item entra visível
 * a todos e é contado em `semDepartamento`.
 */
export function planejarSemadura(
  listaAtual: readonly RespostaPronta[],
  departamentos: ReadonlyArray<{ id: string; nome: string }>,
  gerarId: () => string,
  pack: readonly ItemPack[] = PACK_AUTOCENTER,
): PlanejamentoSemeadura {
  const atalhos = new Set(listaAtual.map((r) => r.atalho));
  const porNome = new Map(departamentos.map((d) => [normalizarNome(d.nome), d.id]));
  const inserir: RespostaPronta[] = [];
  let semDepartamento = 0;
  for (const item of pack) {
    if (atalhos.has(item.atalho)) continue;
    atalhos.add(item.atalho);
    const departamentoId = item.departamentoNome ? (porNome.get(normalizarNome(item.departamentoNome)) ?? null) : null;
    if (item.departamentoNome && !departamentoId) semDepartamento++;
    inserir.push({
      id: gerarId(),
      atalho: item.atalho,
      titulo: item.titulo,
      texto: item.texto,
      departamentoId,
      packOrigem: 'autocenter',
    });
  }
  return { inserir, semDepartamento };
}
