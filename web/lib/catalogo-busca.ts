/**
 * Catálogo rápido de preços/serviços (item 11 da pesquisa): tipos e regras
 * puras, compartilhadas entre painel (tela do dono, composer), copiloto e MCP.
 * Sem I/O aqui — a persistência mora em `catalogo.ts`. Nunca inventa preço:
 * item `consultar` (ou sem preço) gera texto de consulta, nunca um número.
 */

export type TipoPreco = 'a_partir_de' | 'fechado' | 'consultar';

export const CATEGORIAS_SUGERIDAS = [
  'pneu',
  'alinhamento',
  'balanceamento',
  'freios',
  'suspensao',
  'oleo-revisao',
  'pecas',
  'servico',
] as const;

export interface ItemCatalogo {
  id: string;
  servico: string;
  categoria: string;
  medida?: string;
  marca?: string;
  tipoPreco: TipoPreco;
  precoCentavos?: number;
  prazoTipico?: string;
  garantia?: string;
  incluso?: string;
  naoIncluso?: string;
  observacao?: string;
  ativo: boolean;
  atualizadoEm: string;
}

/** Regra que copiloto e MCP recebem junto dos itens (preço só do catálogo). */
export const REGRA_PRECOS_IA =
  'Preço, prazo e garantia: use SOMENTE os itens do catálogo. Se o item não estiver no catálogo ou estiver como consultar, diga que vai confirmar o valor — nunca chute um número.';

export function normalizarTextoBusca(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase('pt-BR')
    .trim()
    .replace(/\s+/g, ' ');
}

// ---------- Medida de pneu ----------

export interface MedidaAnalisada {
  /** Exibição normalizada, ex. "205/55 R16" ou "205/55 R16 91V". */
  exibicao: string;
  /** Chave de busca: só dígitos, ex. "2055516". */
  chave: string;
}

/**
 * Aceita os formatos que o cliente digita: "205/55 R16", "205/55r16",
 * "2055516" e "205/55 R16 91V" (sufixo de carga/velocidade fica na exibição).
 */
export function analisarMedida(texto: string): MedidaAnalisada | null {
  const m = /^(\d{3})\D*(\d{2})\D*(\d{1,2})(?:\s*([A-Za-z0-9][A-Za-z0-9\s]*))?$/.exec(texto.trim());
  if (!m) return null;
  const [, largura, perfil, aro, sufixoBruto] = m;
  const sufixo = (sufixoBruto ?? '').trim().replace(/\s+/g, ' ').toUpperCase();
  // Sufixo longo demais é texto livre colado, não medida: descarta o sufixo.
  const sufixoOk = sufixo && sufixo.length <= 8 ? ` ${sufixo}` : '';
  return {
    exibicao: `${largura}/${perfil} R${aro}${sufixoOk}`,
    chave: `${largura}${perfil}${aro}`,
  };
}

/** Primeira medida citada num texto livre ("quanto o pneu 205/55 R16?"), ou null. */
export function extrairMedida(texto: string): MedidaAnalisada | null {
  const m = /(?:^|[^0-9])(\d{3})\s*(?:\/\s*|\s+)?(\d{2})\s*[Rr]?\s*(\d{1,2})(?![0-9])(?:\s*(\d{2,3}\s?[A-Za-z]{1,2}))?/.exec(texto);
  if (!m) return null;
  return analisarMedida(m[0]);
}

export function chaveMedida(item: Pick<ItemCatalogo, 'medida'>): string | null {
  return item.medida ? analisarMedida(item.medida)?.chave ?? null : null;
}

// ---------- Preço e texto pronto ----------

export function formatarPrecoCentavos(centavos: number): string {
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(centavos / 100);
}

/** Rótulo curto do preço para tabela/dropdown. */
export function resumoPrecoItem(item: ItemCatalogo): string {
  if (item.tipoPreco === 'consultar' || item.precoCentavos === undefined) return 'consultar';
  const valor = formatarPrecoCentavos(item.precoCentavos);
  return item.tipoPreco === 'a_partir_de' ? `a partir de ${valor}` : valor;
}

function tituloItem(item: ItemCatalogo): string {
  const partes = [item.servico.trim()];
  if (item.medida && !normalizarTextoBusca(item.servico).includes(normalizarTextoBusca(item.medida))) {
    partes.push(item.medida.trim());
  }
  if (item.marca) partes.push(item.marca.trim());
  return partes.filter(Boolean).join(' ');
}

/** Texto pronto para inserir no composer: só campos preenchidos, nunca preço inventado. */
export function textoPrecoItem(item: ItemCatalogo): string {
  const titulo = tituloItem(item);
  const semPreco = item.tipoPreco === 'consultar' || item.precoCentavos === undefined;
  const primeira = semPreco
    ? `${titulo} — preço sob consulta: me confirma a marca e o ano que já te passo o valor`
    : `${titulo} — ${resumoPrecoItem(item)}`;
  const frases = [primeira];
  if (item.incluso?.trim()) frases.push(`Incluso: ${item.incluso.trim()}.`);
  if (item.naoIncluso?.trim()) frases.push(`Não incluso: ${item.naoIncluso.trim()}.`);
  if (item.prazoTipico?.trim()) frases.push(`Prazo típico: ${item.prazoTipico.trim()}.`);
  if (item.garantia?.trim()) frases.push(`Garantia: ${item.garantia.trim()}.`);
  return frases.join(' ');
}

// ---------- Busca ----------

function pontuarItem(item: ItemCatalogo, consulta: string, consultaNorm: string, medida: MedidaAnalisada | null): number | null {
  if (medida && chaveMedida(item) === medida.chave) return 0;
  const servico = normalizarTextoBusca(item.servico);
  if (servico.includes(consultaNorm)) return 1;
  if (item.marca && normalizarTextoBusca(item.marca).includes(consultaNorm)) return 2;
  if (normalizarTextoBusca(item.categoria).includes(consultaNorm)) return 3;
  if (consulta && servico.includes(normalizarTextoBusca(consulta))) return 1;
  return null;
}

/** Itens ativos que casam com a busca: medida exata primeiro, depois nome/marca/categoria. */
export function buscarCatalogo(itens: readonly ItemCatalogo[], consulta: string, limite = 8): ItemCatalogo[] {
  const ativos = itens.filter((i) => i.ativo);
  const q = consulta.trim();
  if (!q) return [...ativos].sort((a, b) => a.servico.localeCompare(b.servico, 'pt-BR')).slice(0, limite);
  const medida = analisarMedida(q) ?? extrairMedida(q);
  const qn = normalizarTextoBusca(q);
  const pontuados: Array<{ item: ItemCatalogo; pontos: number }> = [];
  for (const item of ativos) {
    const pontos = pontuarItem(item, q, qn, medida);
    if (pontos !== null) pontuados.push({ item, pontos });
  }
  return pontuados
    .sort((a, b) => a.pontos - b.pontos || a.item.servico.localeCompare(b.item.servico, 'pt-BR'))
    .slice(0, limite)
    .map((p) => p.item);
}

/**
 * Itens relevantes para um texto de conversa (copiloto/MCP): medida citada tem
 * prioridade; sem medida, casa por palavras do serviço/marca/categoria.
 */
export function itensRelevantesPara(textos: readonly string[], itens: readonly ItemCatalogo[], limite = 5): ItemCatalogo[] {
  const juntos = textos.join('\n');
  const medida = extrairMedida(juntos);
  if (medida) {
    const porMedida = buscarCatalogo(itens, medida.exibicao, limite);
    if (porMedida.length) return porMedida;
  }
  const tokens = [...new Set(normalizarTextoBusca(juntos).split(/[^a-z0-9]+/).filter((t) => t.length >= 4))];
  if (!tokens.length) return [];
  const pontuados: Array<{ item: ItemCatalogo; pontos: number }> = [];
  for (const item of itens) {
    if (!item.ativo) continue;
    const alvo = normalizarTextoBusca(`${item.servico} ${item.marca ?? ''} ${item.categoria}`);
    const acertos = tokens.filter((t) => alvo.includes(t)).length;
    if (acertos) pontuados.push({ item, pontos: -acertos });
  }
  return pontuados
    .sort((a, b) => a.pontos - b.pontos || a.item.servico.localeCompare(b.item.servico, 'pt-BR'))
    .slice(0, limite)
    .map((p) => p.item);
}

/** Bloco de contexto para o prompt do copiloto e para o retorno do MCP. */
export function blocoCatalogoParaPrompt(relevantes: readonly ItemCatalogo[]): string {
  if (!relevantes.length) {
    return `CATÁLOGO DE PREÇOS E SERVIÇOS: (nenhum item relevante para esta conversa)\n${REGRA_PRECOS_IA}`;
  }
  const linhas = relevantes.map((i) => `- ${textoPrecoItem(i)}`);
  return `CATÁLOGO DE PREÇOS E SERVIÇOS (tabela atual da loja — preços/prazos/garantias só daqui):\n${linhas.join('\n')}\n${REGRA_PRECOS_IA}`;
}

// ---------- Validação (entrada do dono) ----------

export interface EntradaItemCatalogo {
  servico?: string;
  categoria?: string;
  medida?: string;
  marca?: string;
  tipoPreco?: string;
  precoCentavos?: number | null;
  prazoTipico?: string;
  garantia?: string;
  incluso?: string;
  naoIncluso?: string;
  observacao?: string;
  ativo?: boolean;
}

function textoCurto(valor: unknown, max: number): string | undefined {
  if (typeof valor !== 'string') return undefined;
  const t = valor.replace(/\s+/g, ' ').trim();
  return t ? t.slice(0, max) : undefined;
}

/** Valida/normaliza a entrada do formulário; `erro` legível em pt-BR quando recusa. */
export function validarEntradaItemCatalogo(
  entrada: EntradaItemCatalogo,
): { erro: string } | { item: Omit<ItemCatalogo, 'id' | 'atualizadoEm'> } {
  const servico = textoCurto(entrada.servico, 120);
  if (!servico) return { erro: 'serviço ou peça é obrigatório' };
  const tipoPrecoBruto = (entrada.tipoPreco ?? 'consultar').toString().trim();
  const tipoPreco: TipoPreco =
    tipoPrecoBruto === 'a_partir_de' || tipoPrecoBruto === 'a partir de'
      ? 'a_partir_de'
      : tipoPrecoBruto === 'fechado'
        ? 'fechado'
        : tipoPrecoBruto === 'consultar' || tipoPrecoBruto === ''
          ? 'consultar'
          : ('invalido' as TipoPreco);
  if (tipoPreco !== 'a_partir_de' && tipoPreco !== 'fechado' && tipoPreco !== 'consultar') {
    return { erro: 'tipo de preço deve ser "a partir de", "fechado" ou "consultar"' };
  }
  let precoCentavos: number | undefined;
  if (tipoPreco !== 'consultar') {
    const n = entrada.precoCentavos;
    if (typeof n !== 'number' || !Number.isFinite(n) || Math.round(n) <= 0) {
      return { erro: 'preço é obrigatório quando não é só consulta (use "consultar" se não tiver o valor)' };
    }
    precoCentavos = Math.round(n);
  }
  const medidaBruta = textoCurto(entrada.medida, 40);
  const medida = medidaBruta ? (analisarMedida(medidaBruta)?.exibicao ?? medidaBruta) : undefined;
  return {
    item: {
      servico,
      categoria: textoCurto(entrada.categoria, 40) ?? 'servico',
      ...(medida ? { medida } : {}),
      ...(textoCurto(entrada.marca, 60) ? { marca: textoCurto(entrada.marca, 60) } : {}),
      tipoPreco,
      ...(precoCentavos !== undefined ? { precoCentavos } : {}),
      ...(textoCurto(entrada.prazoTipico, 80) ? { prazoTipico: textoCurto(entrada.prazoTipico, 80) } : {}),
      ...(textoCurto(entrada.garantia, 80) ? { garantia: textoCurto(entrada.garantia, 80) } : {}),
      ...(textoCurto(entrada.incluso, 200) ? { incluso: textoCurto(entrada.incluso, 200) } : {}),
      ...(textoCurto(entrada.naoIncluso, 200) ? { naoIncluso: textoCurto(entrada.naoIncluso, 200) } : {}),
      ...(textoCurto(entrada.observacao, 200) ? { observacao: textoCurto(entrada.observacao, 200) } : {}),
      ativo: entrada.ativo !== false,
    },
  };
}

// ---------- CSV ----------

export const COLUNAS_CSV_CATALOGO = [
  'servico',
  'categoria',
  'medida',
  'marca',
  'tipo_preco',
  'preco',
  'prazo',
  'garantia',
  'incluso',
  'nao_incluso',
  'observacao',
] as const;

function escCsv(valor: string): string {
  return /[",\n\r;]/.test(valor) ? `"${valor.replace(/"/g, '""')}"` : valor;
}

const ROTULO_TIPO_PRECO: Record<TipoPreco, string> = {
  a_partir_de: 'a partir de',
  fechado: 'fechado',
  consultar: 'consultar',
};

export function exportarCsvCatalogo(itens: readonly ItemCatalogo[]): string {
  const linhas = [COLUNAS_CSV_CATALOGO.join(',')];
  for (const i of itens) {
    linhas.push(
      [
        i.servico,
        i.categoria,
        i.medida ?? '',
        i.marca ?? '',
        ROTULO_TIPO_PRECO[i.tipoPreco],
        i.precoCentavos !== undefined && i.tipoPreco !== 'consultar' ? (i.precoCentavos / 100).toFixed(2) : '',
        i.prazoTipico ?? '',
        i.garantia ?? '',
        i.incluso ?? '',
        i.naoIncluso ?? '',
        i.observacao ?? '',
      ]
        .map(escCsv)
        .join(','),
    );
  }
  return `\uFEFF${linhas.join('\n')}\n`;
}

/** Parser CSV simples (aspas com "" escapado), delimitador `,` ou `;` pela primeira linha. */
export function parseCsv(texto: string): string[][] {
  const limpo = texto.replace(/^\uFEFF/, '');
  const primeira = limpo.split(/\r?\n/, 1)[0] ?? '';
  const delim = primeira.includes(';') && !primeira.includes(',') ? ';' : ',';
  const linhas: string[][] = [];
  let linha: string[] = [];
  let campo = '';
  let entreAspas = false;
  let i = 0;
  while (i < limpo.length) {
    const c = limpo[i]!;
    if (entreAspas) {
      if (c === '"') {
        if (limpo[i + 1] === '"') {
          campo += '"';
          i += 2;
          continue;
        }
        entreAspas = false;
        i++;
        continue;
      }
      campo += c;
      i++;
      continue;
    }
    if (c === '"') {
      entreAspas = true;
      i++;
      continue;
    }
    if (c === delim) {
      linha.push(campo);
      campo = '';
      i++;
      continue;
    }
    if (c === '\n' || c === '\r') {
      if (c === '\r' && limpo[i + 1] === '\n') i++;
      linha.push(campo);
      campo = '';
      linhas.push(linha);
      linha = [];
      i++;
      continue;
    }
    campo += c;
    i++;
  }
  if (campo || linha.length) {
    linha.push(campo);
    linhas.push(linha);
  }
  return linhas.filter((l) => l.some((c) => c.trim()));
}

const ALIASES_COLUNA: Record<string, string> = {
  servico: 'servico',
  'serviço': 'servico',
  nome: 'servico',
  categoria: 'categoria',
  medida: 'medida',
  marca: 'marca',
  tipo_preco: 'tipo_preco',
  'tipo de preco': 'tipo_preco',
  'tipo de preço': 'tipo_preco',
  preco: 'preco',
  'preço': 'preco',
  prazo: 'prazo',
  prazo_tipico: 'prazo',
  garantia: 'garantia',
  incluso: 'incluso',
  nao_incluso: 'nao_incluso',
  'não incluso': 'nao_incluso',
  observacao: 'observacao',
  'observação': 'observacao',
};

function parsePrecoCsv(bruto: string): number | null {
  const limpo = bruto.replace(/[^\d,.-]/g, '').trim();
  if (!limpo) return null;
  const valor = Number(limpo.includes('.') && limpo.includes(',') ? limpo.replace(/\./g, '').replace(',', '.') : limpo.replace(',', '.'));
  return Number.isFinite(valor) && valor > 0 ? Math.round(valor * 100) : null;
}

function chaveImportacao(i: { servico: string; medida?: string; marca?: string }): string {
  return [
    normalizarTextoBusca(i.servico),
    chaveMedida(i) ?? normalizarTextoBusca(i.medida ?? ''),
    normalizarTextoBusca(i.marca ?? ''),
  ].join('|');
}

/**
 * Planeja a importação CSV sobre a lista atual: casa por serviço+medida+marca
 * normalizados (atualiza) ou cria. Linha inválida vira erro nomeado; o resto importa.
 */
export function planejarImportacaoCsv(
  csv: string,
  existentes: readonly ItemCatalogo[],
  agoraIso: string,
  novoId: () => string = () => crypto.randomUUID(),
): { itens: ItemCatalogo[]; criados: number; atualizados: number; erros: string[] } {
  const linhas = parseCsv(csv);
  const erros: string[] = [];
  if (!linhas.length) return { itens: [...existentes], criados: 0, atualizados: 0, erros: ['CSV vazio'] };

  let colunas: string[] = [...COLUNAS_CSV_CATALOGO];
  let inicio = 0;
  const cabeca = linhas[0]!.map((c) => ALIASES_COLUNA[normalizarTextoBusca(c)] ?? '');
  if (cabeca.includes('servico')) {
    colunas = cabeca.map((c, idx) => c || COLUNAS_CSV_CATALOGO[idx] || '');
    inicio = 1;
  }

  const finais = existentes.map((i) => ({ ...i }));
  const porChave = new Map(finais.map((i) => [chaveImportacao(i), i] as const));
  let criados = 0;
  let atualizados = 0;

  linhas.slice(inicio).forEach((linha, idx) => {
    const numero = inicio + idx + 1;
    const campo = (nome: string) => {
      const pos = colunas.indexOf(nome);
      return pos >= 0 ? (linha[pos] ?? '').trim() : '';
    };
    const tipoPreco = campo('tipo_preco');
    const precoBruto = campo('preco');
    const precoCentavos = precoBruto ? parsePrecoCsv(precoBruto) : undefined;
    if (precoBruto && precoCentavos === null) {
      erros.push(`linha ${numero}: preço inválido "${precoBruto}"`);
      return;
    }
    const validado = validarEntradaItemCatalogo({
      servico: campo('servico'),
      categoria: campo('categoria') || undefined,
      medida: campo('medida') || undefined,
      marca: campo('marca') || undefined,
      tipoPreco: tipoPreco || 'consultar',
      precoCentavos: precoCentavos ?? null,
      prazoTipico: campo('prazo') || undefined,
      garantia: campo('garantia') || undefined,
      incluso: campo('incluso') || undefined,
      naoIncluso: campo('nao_incluso') || undefined,
      observacao: campo('observacao') || undefined,
    });
    if ('erro' in validado) {
      erros.push(`linha ${numero}: ${validado.erro}`);
      return;
    }
    const chave = chaveImportacao(validado.item);
    const atual = porChave.get(chave);
    if (atual) {
      Object.assign(atual, validado.item, { id: atual.id, atualizadoEm: agoraIso });
      atualizados++;
    } else {
      const novoItem: ItemCatalogo = { ...validado.item, id: novoId(), atualizadoEm: agoraIso };
      finais.push(novoItem);
      porChave.set(chave, novoItem);
      criados++;
    }
  });

  return { itens: finais, criados, atualizados, erros };
}
