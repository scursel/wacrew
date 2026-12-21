import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chaveDaConversa } from '../config/env.js';
import { serializarArquivo, writeJsonAtomicNode } from '../storage/atomic.js';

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

/** Grava o opt-out na ficha da conversa (chave composta ou slug puro). Idempotente. */
export function registrarOptOut(
  arquivo: string,
  candidatos: string[],
  agoraIso: string,
): Promise<boolean> {
  // Leitura-alteração-escrita inteira sob o lock entre processos (o painel grava nas mesmas fichas).
  return serializarArquivo(arquivo, async () => {
    const crm = await lerCrm(arquivo);
    const id = candidatos.find((c) => crm[c]);
    if (!id) return false;
    const contato = crm[id] as ContatoMinimo;
    if (contato.posVendaOptOutEm) return false;
    contato.posVendaOptOutEm = agoraIso;
    await writeJsonAtomicNode(arquivo, crm);
    return true;
  });
}

/** A conversa (chave composta ou slug) está com opt-out registrado? */
export async function estaComOptOut(arquivo: string, candidatos: string[]): Promise<boolean> {
  const crm = await lerCrm(arquivo);
  return candidatos.some((c) => Boolean(crm[c]?.posVendaOptOutEm));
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
