import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { chaveDaConversa } from '../config/env.js';
import { serializarArquivo, writeJsonAtomicNode } from '../storage/atomic.js';

/** Sidecar `.contacts.json` (mesmo formato de `src/storage/contactStore.ts`). */
interface SidecarContatos {
  contacts?: Record<string, { phone?: string; lid?: string }>;
}

/**
 * Opt-out de pós-venda (Feature A): o cliente que manda SAIR/parar no chat
 * tem o registro na ficha (`posVendaOptOutEm` em `.contatos-crm.json`) e
 * nenhum lembrete futuro sai para ele. O coletor só lê/escreve esse campo —
 * o resto da ficha é do painel. Escrita atômica serializada, best-effort.
 */

interface ContatoMinimo {
  id: string;
  posVendaOptOutEm?: string;
  [chave: string]: unknown;
}

/** "SAIR"/"parar"/"stop" como mensagem inteira — mesma regra do painel. */
export function ehOptOut(texto: string): boolean {
  return /^\s*(sair|parar|stop)\b[\s!.]*$/i.test(texto.trim());
}

async function lerCrm(arquivo: string): Promise<Record<string, ContatoMinimo>> {
  try {
    const raw = JSON.parse(await readFile(arquivo, 'utf8')) as unknown;
    return raw && typeof raw === 'object' && !Array.isArray(raw)
      ? (raw as Record<string, ContatoMinimo>)
      : {};
  } catch {
    return {};
  }
}

/** Separa o prefixo `<linha>--` (mt- linha) do slug puro; sem prefixo, linha vazia. */
function separarPrefixo(chave: string): { prefixo: string; puro: string } {
  const idx = chave.indexOf('--');
  return idx > 0
    ? { prefixo: chave.slice(0, idx + 2), puro: chave.slice(idx + 2) }
    : { prefixo: '', puro: chave };
}

/** Lê o sidecar `.contacts.json` da linha; ausente/inválido = vazio. */
async function lerSidecar(
  contatosArquivo: string,
): Promise<Record<string, { phone?: string; lid?: string }>> {
  try {
    const raw = JSON.parse(await readFile(contatosArquivo, 'utf8')) as SidecarContatos;
    return raw?.contacts && typeof raw.contacts === 'object' ? raw.contacts : {};
  } catch {
    return {};
  }
}

/** Sidecar da linha: por padrão ao lado do CRM; no multi-linha o CRM é global. */
function arquivoContatos(arquivoCrmPath: string, override?: string): string {
  return override?.trim() ? override : join(dirname(arquivoCrmPath), '.contacts.json');
}

/**
 * Chaves irmãs (LID × telefone) da MESMA linha para uma chave `[<linha>--]dm-<id>`.
 * Usa o sidecar de contatos; grupo, chave desconhecida ou sem irmão devolve só a própria.
 */
function chavesIrmaos(
  chave: string,
  sidecar: Record<string, { phone?: string; lid?: string }>,
  crm: Record<string, ContatoMinimo>,
): string[] {
  const { prefixo, puro } = separarPrefixo(chave);
  const m = /^dm-(\d+)$/.exec(puro);
  if (!m?.[1]) return [chave];
  const id = m[1];
  const entry = sidecar[id];
  const lid = entry?.lid === id ? id : undefined;
  const tel = entry?.phone ?? (lid ? undefined : /^\d{8,}$/.test(id) ? id : undefined);
  if (!tel) return [chave];
  const partes = new Set<string>([tel, id]);
  for (const [userPart, e] of Object.entries(sidecar)) {
    if (e?.phone === tel) partes.add(userPart);
  }
  const out = [...partes].map((p) => `${prefixo}dm-${p}`);
  const existentes = out.filter((c) => c in crm);
  return existentes.length ? existentes : out;
}

/** Grava o opt-out na ficha da conversa e nos irmãos LID/telefone da mesma linha. Idempotente. */
export function registrarOptOut(
  arquivo: string,
  candidatos: string[],
  agoraIso: string,
  contatosArquivo?: string,
): Promise<boolean> {
  // Leitura-alteração-escrita inteira sob o lock entre processos (o painel grava nas mesmas fichas).
  return serializarArquivo(arquivo, async () => {
    const crm = await lerCrm(arquivo);
    const id = candidatos.find((c) => crm[c]);
    if (!id) return false;
    const contato = crm[id] as ContatoMinimo;
    if (contato.posVendaOptOutEm) return false;
    const sidecar = await lerSidecar(arquivoContatos(arquivo, contatosArquivo));
    const alvos = new Set<string>([id, ...chavesIrmaos(id, sidecar, crm)]);
    for (const c of alvos) {
      const reg = crm[c];
      if (reg && !reg.posVendaOptOutEm) reg.posVendaOptOutEm = agoraIso;
    }
    await writeJsonAtomicNode(arquivo, crm);
    return true;
  });
}

/** A conversa (chave composta ou slug) ou um irmão LID/telefone da mesma linha tem opt-out? */
export async function estaComOptOut(
  arquivo: string,
  candidatos: string[],
  contatosArquivo?: string,
): Promise<boolean> {
  const crm = await lerCrm(arquivo);
  const sidecar = await lerSidecar(arquivoContatos(arquivo, contatosArquivo));
  const todas = new Set<string>(candidatos);
  for (const c of candidatos) for (const irmao of chavesIrmaos(c, sidecar, crm)) todas.add(irmao);
  return [...todas].some((c) => Boolean(crm[c]?.posVendaOptOutEm));
}

/** Caminho do arquivo CRM: override do painel ou o do DATA_DIR da linha. */
export function arquivoCrm(dataDir: string, override?: string): string {
  return override?.trim() ? override : join(dataDir, '.contatos-crm.json');
}

/** Chaves candidatas da conversa no CRM (composta primeiro, slug puro depois). */
export function chavesCrm(slug: string, linhaId: string): string[] {
  const composta = chaveDaConversa(slug, linhaId);
  return composta === slug ? [slug] : [composta, slug];
}
