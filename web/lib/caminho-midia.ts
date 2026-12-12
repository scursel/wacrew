import { posix } from 'node:path';
import {
  chaveDe,
  idDaLinhaPadrao,
  lerLinhasSincrono,
  registroSintetizado,
  type RegistroLinhas,
} from './linhas';

/**
 * O que pode sair pelas rotas de mídia: arquivo dentro de uma pasta de mídia de
 * um chat, ou a foto do chat. Histórico, estado do painel, tokens e qualquer
 * coisa com segmento começando em ponto ficam de fora.
 *
 * Multi-linha (F5): na 2ª linha o caminho relativo tem o prefixo do dataDir
 * dela (`linhas/oficina/<slug>/audio/…`, avatar com 4 segmentos). As funções
 * abaixo são cientes do registro: casam o prefixo mais longo de uma linha
 * não-padrão e `slugDoCaminho` devolve a CHAVE completa
 * (`oficina--<slug>`), que é o que `exigirChat` confere. Sem registro
 * (1 linha) o comportamento é o legado, byte a byte.
 */
export const PASTAS_DE_MIDIA: ReadonlySet<string> = new Set([
  'audio',
  'video',
  'image',
  'document',
  'sticker',
  'gif',
]);

function segmentoValido(s: string): boolean {
  return s.length > 0 && !s.startsWith('.') && !s.includes('\\');
}

function registroCorrente(): RegistroLinhas {
  try {
    return lerLinhasSincrono();
  } catch {
    return registroSintetizado();
  }
}

/** Prefixos de dataDir das linhas não-padrão, do mais longo ao mais curto. */
function prefixosOrdenados(registro: RegistroLinhas): Array<{ linha: string; prefixo: string[] }> {
  return registro.linhas
    .filter((l) => !l.padrao && l.dataDir !== '.')
    .map((l) => ({ linha: l.id, prefixo: l.dataDir.split('/').filter(Boolean) }))
    .sort((a, b) => b.prefixo.length - a.prefixo.length);
}

function casarPrefixo(partes: string[], registro: RegistroLinhas): { linha: string; resto: string[] } | null {
  for (const { linha, prefixo } of prefixosOrdenados(registro)) {
    if (partes.length > prefixo.length && prefixo.every((seg, i) => partes[i] === seg)) {
      return { linha, resto: partes.slice(prefixo.length) };
    }
  }
  return null;
}

function ehMidiaDoResto(resto: string[]): boolean {
  if (resto.length === 2) return resto[1] === 'avatar.jpg';
  if (resto.length !== 3) return false;
  const [, pasta, arquivo] = resto as [string, string, string];
  return PASTAS_DE_MIDIA.has(pasta!) && !arquivo!.toLowerCase().endsWith('.jsonl');
}

export function ehCaminhoDeMidia(rel: string, registro: RegistroLinhas = registroCorrente()): boolean {
  const partes = rel.split('/');
  if (!partes.every(segmentoValido)) return false;
  const casado = casarPrefixo(partes, registro);
  if (casado) return ehMidiaDoResto(casado.resto);
  return ehMidiaDoResto(partes);
}

export function slugDoCaminho(rel: string, registro: RegistroLinhas = registroCorrente()): string {
  const partes = rel.split('/');
  const casado = casarPrefixo(partes, registro);
  if (casado) {
    const puro = casado.resto[0] ?? '';
    // ChaveDe colapsa a padrão para o slug puro; aqui a linha é não-padrão.
    return chaveDe(casado.linha, puro, registro);
  }
  return partes[0] ?? '';
}

/** Linha dona do caminho de mídia (padrão quando o prefixo é legado). */
export function linhaDoCaminhoMidia(rel: string, registro: RegistroLinhas = registroCorrente()): string {
  const casado = casarPrefixo(rel.split('/'), registro);
  return casado?.linha ?? idDaLinhaPadrao(registro);
}

/**
 * Caminho absoluto local: `/x` (POSIX) ou `C:\x` (Windows com letra de unidade).
 * UNC (`\\servidor\x`) NÃO conta: cai na checagem de DATA_DIR e é recusado, para
 * o servidor não abrir compartilhamento de rede. Relativo (mediaPath) não casa.
 */
export function ehCaminhoAbsoluto(p: string): boolean {
  return posix.isAbsolute(p) || /^[A-Za-z]:[\\/]/.test(p);
}
