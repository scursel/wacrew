import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { alterarJsonAtomico } from './json-store';
import { DATA_DIR } from './paths';
import { chavePlaca, normalizarPlaca, placaValida } from './placa';
import type { ServicoVeiculo, Veiculo } from './veiculos';

export type { Veiculo } from './veiculos';

export interface ContatoCrm {
  id: string;
  nome: string;
  telefone: string;
  email?: string;
  empresa?: string;
  cargo?: string;
  notas?: string;
  etiquetas?: string[];
  camposCustom?: Record<string, string>;
  /** Veículos do cliente (ficha estruturada); ausente = só o texto legado, se houver. */
  veiculos?: Veiculo[];
  bloqueado?: boolean;
  /** Pós-venda: ISO de quando o cliente pediu para não receber lembretes (SAIR/parar). */
  posVendaOptOutEm?: string;
  atualizadoEm: string;
}

function textoOpcional(v: unknown): string | undefined {
  if (typeof v !== 'string') return undefined;
  const t = v.trim();
  return t || undefined;
}

function numeroOpcional(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined;
}

function servicoVeiculo(raw: unknown): ServicoVeiculo | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as Record<string, unknown>;
  const data = textoOpcional(r.data);
  const km = numeroOpcional(r.km);
  if (!data && km === undefined) return undefined;
  return { ...(data ? { data } : {}), ...(km !== undefined ? { km } : {}) };
}

/**
 * Valida e limpa a lista de veículos vinda da borda (formulário/rota): modelo
 * é obrigatório, placa preenchida precisa ser válida (erro em português para a
 * tela), e exatamente um veículo fica como principal. Lança Error com a
 * mensagem para o chamador devolver 400.
 */
export function sanitizarVeiculos(raw: unknown): Veiculo[] {
  if (!Array.isArray(raw)) throw new Error('veículos deve ser uma lista');
  const agora = new Date().toISOString();
  const lista: Veiculo[] = raw.map((item, i) => {
    if (!item || typeof item !== 'object') throw new Error(`veículo ${i + 1}: dados inválidos`);
    const v = item as Record<string, unknown>;
    const modelo = textoOpcional(v.modelo) ?? '';
    if (!modelo) throw new Error('modelo do veículo é obrigatório');
    const placaRaw = typeof v.placaNormalizada === 'string' ? v.placaNormalizada : typeof v.placa === 'string' ? v.placa : '';
    const placaNormalizada = normalizarPlaca(placaRaw);
    if (placaRaw.trim() && !placaValida(placaNormalizada)) throw new Error('placa inválida');
    const proximoRaw = v.proximo && typeof v.proximo === 'object' ? (v.proximo as Record<string, unknown>) : null;
    const proximoServico = proximoRaw ? textoOpcional(proximoRaw.servico) : undefined;
    const proximoKm = proximoRaw ? numeroOpcional(proximoRaw.km) : undefined;
    const proximoData = proximoRaw ? textoOpcional(proximoRaw.data) : undefined;
    return {
      id: textoOpcional(v.id) ?? randomUUID(),
      placaNormalizada,
      marca: textoOpcional(v.marca),
      modelo,
      ano: numeroOpcional(v.ano),
      motor: textoOpcional(v.motor),
      kmAtual: numeroOpcional(v.kmAtual),
      kmEm: textoOpcional(v.kmEm),
      medidaPneu: textoOpcional(v.medidaPneu),
      ultimoOleo: servicoVeiculo(v.ultimoOleo),
      ultimaRevisao: servicoVeiculo(v.ultimaRevisao),
      ...(proximoServico
        ? { proximo: { servico: proximoServico, ...(proximoData ? { data: proximoData } : {}), ...(proximoKm !== undefined ? { km: proximoKm } : {}) } }
        : {}),
      principal: v.principal === true,
      legadoTexto: textoOpcional(v.legadoTexto),
      atualizadoEm: textoOpcional(v.atualizadoEm) ?? agora,
    } satisfies Veiculo;
  });
  // Dedupe pela chave de equivalência: antiga e Mercosul da mesma placa são
  // o mesmo carro — fica o primeiro, herdando o principal se o removido era.
  const porChave = new Map<string, Veiculo>();
  const dedupada: Veiculo[] = [];
  for (const v of lista) {
    const chave = v.placaNormalizada ? chavePlaca(v.placaNormalizada) : '';
    const mantido = chave ? porChave.get(chave) : undefined;
    if (mantido) {
      if (v.principal === true && mantido.principal !== true) mantido.principal = true;
      continue;
    }
    if (chave) porChave.set(chave, v);
    dedupada.push(v);
  }
  let principalDefinido = false;
  for (const v of dedupada) {
    v.principal = v.principal === true && !principalDefinido;
    if (v.principal) principalDefinido = true;
  }
  if (!principalDefinido && dedupada.length > 0) (dedupada[0] as Veiculo).principal = true;
  // Limpa opcionais vazios para o arquivo não carregar `undefined` disfarçado.
  return dedupada.map((v) => Object.fromEntries(Object.entries(v).filter(([, val]) => val !== undefined)) as Veiculo);
}

const arquivoCrm = (dataDir = DATA_DIR) => join(dataDir, '.contatos-crm.json');

export async function lerContatosCrm(dataDir = DATA_DIR): Promise<Record<string, ContatoCrm>> {
  try {
    const parsed = JSON.parse(await readFile(arquivoCrm(dataDir), 'utf8')) as Record<string, ContatoCrm>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export async function obterContatoCrm(id: string, dataDir = DATA_DIR): Promise<ContatoCrm | null> {
  const todos = await lerContatosCrm(dataDir);
  return todos[id] ?? null;
}

function aplicarContatoCrm(
  todos: Record<string, ContatoCrm>,
  input: Omit<ContatoCrm, 'atualizadoEm' | 'nome' | 'telefone'> & { atualizadoEm?: string; nome?: string; telefone?: string },
): ContatoCrm {
  const id = input.id.trim();
  if (!id) throw new Error('id obrigatório');
  const existente = todos[id];
  const limpo: ContatoCrm = {
    id,
    nome: input.nome?.trim() || existente?.nome || id,
    telefone: input.telefone?.trim() || existente?.telefone || '',
    ...(input.email !== undefined ? { email: input.email.trim() || undefined } : existente?.email ? { email: existente.email } : {}),
    ...(input.empresa !== undefined
      ? { empresa: input.empresa.trim() || undefined }
      : existente?.empresa
        ? { empresa: existente.empresa }
        : {}),
    ...(input.cargo !== undefined ? { cargo: input.cargo.trim() || undefined } : existente?.cargo ? { cargo: existente.cargo } : {}),
    ...(input.notas !== undefined ? { notas: input.notas.trim() || undefined } : existente?.notas ? { notas: existente.notas } : {}),
    ...(input.etiquetas !== undefined ? { etiquetas: input.etiquetas } : existente?.etiquetas ? { etiquetas: existente.etiquetas } : {}),
    ...(input.camposCustom !== undefined
      ? { camposCustom: input.camposCustom }
      : existente?.camposCustom
        ? { camposCustom: existente.camposCustom }
        : {}),
    ...(input.veiculos !== undefined
      ? { veiculos: sanitizarVeiculos(input.veiculos) }
      : existente?.veiculos
        ? { veiculos: existente.veiculos }
        : {}),
...(input.bloqueado !== undefined
      ? { bloqueado: input.bloqueado }
      : existente?.bloqueado !== undefined
        ? { bloqueado: existente.bloqueado }
        : {}),
    ...(input.posVendaOptOutEm !== undefined
      ? input.posVendaOptOutEm
        ? { posVendaOptOutEm: input.posVendaOptOutEm }
        : {}
      : existente?.posVendaOptOutEm
        ? { posVendaOptOutEm: existente.posVendaOptOutEm }
        : {}),
    atualizadoEm: input.atualizadoEm ?? new Date().toISOString(),
  };
  todos[id] = limpo;
  return limpo;
}

export async function salvarContatoCrm(
  input: Omit<ContatoCrm, 'atualizadoEm' | 'nome' | 'telefone'> & { atualizadoEm?: string; nome?: string; telefone?: string },
  dataDir = DATA_DIR,
): Promise<ContatoCrm> {
  if (!input.id.trim()) throw new Error('id obrigatório');
  let limpo!: ContatoCrm;
  await alterarJsonAtomico<Record<string, ContatoCrm>>(arquivoCrm(dataDir), {}, (todos) => {
    if (!todos || typeof todos !== 'object' || Array.isArray(todos)) throw new Error('CRM inválido');
    limpo = aplicarContatoCrm(todos, input);
  });
  return limpo;
}

/**
 * Grava só os veículos de um contato (rota da equipe): encontra o contato por
 * qualquer um dos ids candidatos (chave composta, slug, irmãos de DM) e troca
 * apenas `veiculos`, preservando todo o resto — inclusive `camposCustom`
 * (o texto legado nunca é apagado por esta via). Sem contato existente, cria
 * um mínimo com o id principal informado.
 */
export async function salvarVeiculosDoContato(
  input: { ids: string[]; id: string; nome?: string; telefone?: string; veiculos: unknown; removerId?: string },
  dataDir = DATA_DIR,
): Promise<ContatoCrm> {
  const veiculos = sanitizarVeiculos(input.veiculos);
  const removerId = input.removerId?.trim() || undefined;
  const idPrincipal = input.id.trim();
  if (!idPrincipal) throw new Error('id obrigatório');
  const candidatos = [...new Set(input.ids.map((x) => x.trim()).filter(Boolean))];
  let limpo!: ContatoCrm;
  await alterarJsonAtomico<Record<string, ContatoCrm>>(arquivoCrm(dataDir), {}, (todos) => {
    if (!todos || typeof todos !== 'object' || Array.isArray(todos)) throw new Error('CRM inválido');
    const idExistente = candidatos.find((c) => todos[c]) ?? idPrincipal;
    const existente = todos[idExistente];
    // Com removerId, filtra sobre a lista ATUAL dentro desta escrita atômica —
    // a lista que a rota leu antes pode estar velha (edição simultânea do dono).
    const veiculosFinais = removerId
      ? sanitizarVeiculos((existente?.veiculos ?? []).filter((v) => v.id !== removerId))
      : veiculos;
    limpo = {
      id: idExistente,
      nome: existente?.nome || input.nome?.trim() || idExistente,
      telefone: existente?.telefone || input.telefone?.trim() || '',
      ...(existente?.email ? { email: existente.email } : {}),
      ...(existente?.empresa ? { empresa: existente.empresa } : {}),
      ...(existente?.cargo ? { cargo: existente.cargo } : {}),
      ...(existente?.notas ? { notas: existente.notas } : {}),
      ...(existente?.etiquetas ? { etiquetas: existente.etiquetas } : {}),
      ...(existente?.camposCustom ? { camposCustom: existente.camposCustom } : {}),
      ...(veiculosFinais.length > 0 ? { veiculos: veiculosFinais } : {}),
      ...(existente?.bloqueado !== undefined ? { bloqueado: existente.bloqueado } : {}),
      // SAIR do pós-venda sobrevive a edição/remoção de veículos pela equipe.
      ...(existente?.posVendaOptOutEm ? { posVendaOptOutEm: existente.posVendaOptOutEm } : {}),
      atualizadoEm: new Date().toISOString(),
    };
    todos[idExistente] = limpo;
  });
  return limpo;
}

export async function removerContatoCrm(id: string, dataDir = DATA_DIR): Promise<boolean> {
  let removeu = false;
  await alterarJsonAtomico<Record<string, ContatoCrm>>(arquivoCrm(dataDir), {}, (todos) => {
    if (!todos || typeof todos !== 'object' || Array.isArray(todos)) throw new Error('CRM inválido');
    if (id in todos) {
      delete todos[id];
      removeu = true;
    }
  });
  return removeu;
}

function escaparCsv(val: string): string {
  const seguro = /^[=+\-@\t\r]/.test(val) ? `'${val}` : val;
  if (/[",\n\r;]/.test(seguro)) return `"${seguro.replace(/"/g, '""')}"`;
  return seguro;
}

export function exportarContatosCsv(lista: ContatoCrm[]): string {
  const cab = ['id', 'nome', 'telefone', 'email', 'empresa', 'cargo', 'notas', 'etiquetas', 'bloqueado'];
  const linhas = [cab.join(',')];
  for (const c of lista) {
    linhas.push(
      [
        c.id,
        c.nome,
        c.telefone,
        c.email ?? '',
        c.empresa ?? '',
        c.cargo ?? '',
        c.notas ?? '',
        (c.etiquetas ?? []).join('|'),
        c.bloqueado ? 'sim' : 'nao',
      ]
        .map(escaparCsv)
        .join(','),
    );
  }
  return `\uFEFF${linhas.join('\n')}\n`;
}

function parseLinhaCsv(linha: string, delim: string): string[] {
  const cols: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < linha.length; i++) {
    const ch = linha[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (linha[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delim) {
      cols.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  cols.push(cur.trim());
  return cols;
}

export async function importarContatosCsv(
  csvBruto: string,
  dataDir = DATA_DIR,
): Promise<{ importados: number; ignorados: number }> {
  const limpo = csvBruto.replace(/^\uFEFF/, '').trim();
  if (!limpo) return { importados: 0, ignorados: 0 };
  const linhas = limpo.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (linhas.length < 2) return { importados: 0, ignorados: 0 };

  const headerRaw = linhas[0]!;
  const delim = headerRaw.includes(';') && !headerRaw.includes(',') ? ';' : ',';
  const headers = parseLinhaCsv(headerRaw, delim).map((h) => h.toLowerCase());

  const idx = (nomes: string[]) => headers.findIndex((h) => nomes.includes(h));
  const iId = idx(['id', 'slug']);
  const iNome = idx(['nome', 'name']);
  const iTel = idx(['telefone', 'phone', 'whatsapp', 'numero']);
  const iEmail = idx(['email', 'e-mail']);
  const iEmp = idx(['empresa', 'company']);
  const iCargo = idx(['cargo', 'role']);
  const iNotas = idx(['notas', 'notes', 'observacoes']);
  const iTags = idx(['etiquetas', 'tags']);

  const lote: Array<Omit<ContatoCrm, 'atualizadoEm'>> = [];
  let ignorados = 0;
  for (let r = 1; r < linhas.length; r++) {
    const cols = parseLinhaCsv(linhas[r]!, delim);
    const tel = iTel >= 0 ? (cols[iTel] ?? '').replace(/\D+/g, '') : '';
    const nome = iNome >= 0 ? (cols[iNome] ?? '') : '';
    const idCol = iId >= 0 ? (cols[iId] ?? '') : '';
    const id = idCol || (tel ? `dm-${tel}` : '');
    if (!id) {
      ignorados++;
      continue;
    }
    const tagsRaw = iTags >= 0 ? (cols[iTags] ?? '') : '';
    const etiquetas = tagsRaw
      ? tagsRaw
          .split(/[|;]/)
          .map((t) => t.trim())
          .filter(Boolean)
      : undefined;
    lote.push({
      id,
      nome: nome || tel || id,
      telefone: tel,
      ...(iEmail >= 0 && cols[iEmail] ? { email: cols[iEmail] } : {}),
      ...(iEmp >= 0 && cols[iEmp] ? { empresa: cols[iEmp] } : {}),
      ...(iCargo >= 0 && cols[iCargo] ? { cargo: cols[iCargo] } : {}),
      ...(iNotas >= 0 && cols[iNotas] ? { notas: cols[iNotas] } : {}),
      ...(etiquetas ? { etiquetas } : {}),
    });
  }
  if (lote.length > 0) {
    await alterarJsonAtomico<Record<string, ContatoCrm>>(arquivoCrm(dataDir), {}, (todos) => {
      if (!todos || typeof todos !== 'object' || Array.isArray(todos)) throw new Error('CRM inválido');
      for (const item of lote) aplicarContatoCrm(todos, item);
    });
  }
  return { importados: lote.length, ignorados };
}
