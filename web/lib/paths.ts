import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import {
  controlUrlDaLinha as controlUrlDoRegistro,
  dataDirDaLinha as dataDirAbsolutoDaLinha,
  idDaLinhaPadrao,
  lerLinhasSincrono,
  linhaDeChave,
  linhaPadrao,
  linhaPorId,
  normalizarChave,
  registroSintetizado,
  separarChave,
  type Linha,
  type RegistroLinhas,
} from './linhas';

export type { Linha, RegistroLinhas } from './linhas';

/**
 * Raiz dos dados coletados. O painel roda em `web/`, então por padrão aponta
 * para `../data` (a pasta que o coletor escreve). Override via WAC_DATA_DIR.
 */
export const DATA_DIR = process.env.WAC_DATA_DIR
  ? resolve(process.env.WAC_DATA_DIR)
  : resolve(process.cwd(), '..', 'data');

/** Arquivo de grupos do coletor (o mesmo que o coletor lê/escreve). */
export const GROUPS_CONFIG = process.env.WAC_GROUPS_CONFIG
  ? resolve(process.env.WAC_GROUPS_CONFIG)
  : resolve(process.cwd(), '..', 'groups.config.json');

/** Estado publicado pelo coletor (conexão + QR). */
export const STATUS_FILE = join(DATA_DIR, '.collector-status.json');

/** Preferências do painel (modelo/idioma de transcrição). */
export const SETTINGS_FILE = join(DATA_DIR, '.panel-settings.json');

/**
 * Sidecar volátil de presença escrito pelo coletor (estado ATUAL por conversa:
 * digitando/online/visto por último). Opcional: se não existir, o painel não
 * mostra presença. O coletor sobrescreve; o painel só lê.
 */
export const PRESENCE_FILE = join(DATA_DIR, '.presence.json');

/** Tags por grupo (jid -> string[]). Arquivo do painel; o coletor não toca. */
export const TAGS_FILE = join(DATA_DIR, '.group-tags.json');

/** API de controle do coletor (envio de mensagens), em 127.0.0.1. */
export const CONTROL_URL = `http://127.0.0.1:${process.env.WAC_CONTROL_PORT ?? '4310'}`;

/** Ids (LID/número) marcados como "meu time". Arquivo do painel. */
export const TEAM_FILE = join(DATA_DIR, '.team.json');

/**
 * Mapa de contatos LID↔telefone↔nome escrito pelo coletor. Opcional: se não
 * existir (coletor antigo), o painel cai no comportamento anterior.
 */
export const CONTACTS_FILE = join(DATA_DIR, '.contacts.json');

/**
 * Estado de chats (pinned/muted/archived/markedAsUnread) escrito pelo coletor.
 * Opcional: se não existir (coletor antigo ou nunca recebeu chats.upsert), o
 * painel trata todas as conversas como ativas/não-fixadas.
 */
export const CHATS_FILE = join(DATA_DIR, '.chats.json');

/** Dotfiles/dot-dirs de segredo que nunca podem ser lidos como mídia/caminho de chat. */
const DOTFILES_SENSIVEIS = new Set([
  '.ia', '.google', '.equipe', '.webhooks', '.webhooks.json', '.inboxes.json',
  '.saude-ia.json', '.triagem.json', '.resumos-conversa.json', '.orcamentos.json',
  // Multi-linha: o registro de linhas descreve portas/pastas de toda a
  // instalação e o lock do supervisor é interno — nunca mídia nem chat.
  '.linhas.json', '.supervisor.lock', '.jobs.json',
]);

/**
 * Junta caminhos dentro de DATA_DIR bloqueando path traversal (../) e dotfiles/
 * dot-dirs sensíveis (.ia, .equipe, .google, .webhooks.json…). Dot-dirs internos
 * de trabalho (ex.: `.tmp-outbound`) continuam permitidos.
 */
function resolverSeguro(base: string, ...parts: string[]): string {
  const full = resolve(base, ...parts);
  if (full !== base && !full.startsWith(base + sep)) {
    throw new Error('Caminho fora de DATA_DIR bloqueado');
  }
  const relativo = full === base ? '' : full.slice(base.length + sep.length);
  // Todos os segmentos (não só o primeiro): `linhas/<id>/.jobs.json` dentro da
  // raiz não pode vazar por um handler genérico sobre safeDataPath (F10/nota).
  if (relativo && relativo.split(sep).some((seg) => DOTFILES_SENSIVEIS.has(seg))) {
    throw new Error('Caminho com arquivo/pasta oculta bloqueado');
  }
  return full;
}

export function safeDataPath(...parts: string[]): string {
  return resolverSeguro(DATA_DIR, ...parts);
}

// ---------- Multi-linha (fatia 1): caminhos e URL por linha ----------

/** Registro presente mas inválido (F10): falha fechada, legível como 503 nas rotas. */
export class ErroRegistroLinhas extends Error {
  readonly status = 503;
  constructor(message: string) {
    super(message);
    this.name = 'ErroRegistroLinhas';
  }
}

/**
 * Registro de linhas (F10): síntese APENAS quando `.linhas.json` não existe
 * (instalação de 1 linha, comportamento de hoje). Arquivo presente mas
 * inválido lança `ErroRegistroLinhas` (503) — sintetizar por cima destruiria
 * prefixos de chave (`oficina--dm-X` → `oficina-dm-X`) e gravaria órfãos.
 */
let ultimoErroRegistro = '';
export function registroDeLinhas(): RegistroLinhas {
  try {
    return lerLinhasSincrono(DATA_DIR);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (!existsSync(join(DATA_DIR, '.linhas.json'))) return registroSintetizado();
    if (msg !== ultimoErroRegistro) {
      ultimoErroRegistro = msg;
      console.error(`[linhas] ${msg} — recusando operar com registro inválido (503)`);
    }
    throw new ErroRegistroLinhas(msg);
  }
}

/** Linha por id (a padrão quando id é omitido); id desconhecido lança erro legível. */
export function linhaResolvida(id?: string, registro: RegistroLinhas = registroDeLinhas()): Linha {
  if (!id) return linhaPadrao(registro);
  return linhaPorId(id, registro) ?? (() => { throw new Error(`linha desconhecida: "${id}"`); })();
}

/** DATA_DIR absoluto da linha (a padrão é o próprio DATA_DIR). */
export function dirDaLinha(id?: string, registro?: RegistroLinhas): string {
  const linha = linhaResolvida(id, registro);
  return dataDirAbsolutoDaLinha(linha, DATA_DIR);
}

/**
 * Como `safeDataPath`, mas dentro do DATA_DIR da linha: o slug é sempre o
 * puro de dentro dela. Mesmo bloqueio de traversal e de dotfiles sensíveis.
 */
export function safeDataPathLinha(id: string | undefined, ...parts: string[]): string {
  return resolverSeguro(dirDaLinha(id), ...parts);
}

/** Arquivos internos do coletor de cada linha (a padrão mantém os exports legados). */
export function statusFileDaLinha(id?: string): string {
  return join(dirDaLinha(id), '.collector-status.json');
}
export function presenceFileDaLinha(id?: string): string {
  return join(dirDaLinha(id), '.presence.json');
}
export function contactsFileDaLinha(id?: string): string {
  return join(dirDaLinha(id), '.contacts.json');
}
export function chatsFileDaLinha(id?: string): string {
  return join(dirDaLinha(id), '.chats.json');
}

/**
 * groups.config da linha, resolvido e conferido dentro da raiz do volume
 * (pai de DATA_DIR): o registro só pode apontar até um nível acima.
 */
export function groupsConfigDaLinha(id?: string, registro: RegistroLinhas = registroDeLinhas()): string {
  const linha = linhaResolvida(id, registro);
  const raizVolume = dirname(DATA_DIR);
  const full = resolve(DATA_DIR, linha.groupsConfig);
  if (full === DATA_DIR || !full.startsWith(raizVolume + sep)) {
    throw new Error(`groupsConfig da linha "${linha.id}" foge da raiz do volume: "${linha.groupsConfig}"`);
  }
  return full;
}

/**
 * URL do servidor de controle da linha (id omitido = padrão). `CONTROL_URL`
 * continua sendo o alias da padrão para os chamadores que ainda não olham
 * a conversa; conversa com linha conhecida NÃO deve usar o alias.
 */
export function controlUrlDaLinha(id?: string, registro: RegistroLinhas = registroDeLinhas()): string {
  return controlUrlDoRegistro(linhaResolvida(id, registro).id, registro);
}

/**
 * Resolução de linha de um pedido HTTP (fatia 3): com chave/slug, a linha
 * sai DA CHAVE no servidor (nunca de um parâmetro livre); sem chave, vale
 * o `linha` explícito validado contra o registro (desconhecido lança);
 * sem nenhum dos dois, a padrão — comportamento de hoje.
 */
export function linhaIdDoPedido(chaveOuSlug?: string | null, linhaExplicita?: string | null): string {
  const registro = registroDeLinhas();
  if (chaveOuSlug) return linhaDeChave(normalizarChave(chaveOuSlug, registro), registro);
  if (linhaExplicita) return linhaResolvida(linhaExplicita, registro).id;
  return idDaLinhaPadrao(registro);
}

export function urlDeControleDoPedido(chaveOuSlug?: string | null, linhaExplicita?: string | null): string {
  return controlUrlDaLinha(linhaIdDoPedido(chaveOuSlug, linhaExplicita));
}

/** Cabeçalho JSON + Bearer do coletor quando CONTROL_TOKEN está configurado. */
export function cabecalhoControle(extra: Record<string, string> = {}): Record<string, string> {
  const token = process.env.CONTROL_TOKEN?.trim();
  return {
    "Content-Type": "application/json",
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...extra,
  };
}

/** Slug puro (dentro da linha) de uma chave recebida num pedido. */
export function slugPuroDoPedido(chaveOuSlug: string): string {
  const registro = registroDeLinhas();
  return separarChave(normalizarChave(chaveOuSlug, registro), registro).slug;
}

export { idDaLinhaPadrao };

/** Valida um caminho absoluto contra dotfile/dot-dir (para tools de mídia do MCP). */
export function bloquearDotfile(abs: string): string {
  const partes = abs.split(sep);
  if (partes.some((seg) => seg.startsWith('.'))) {
    throw new Error('Caminho com arquivo/pasta oculta bloqueado');
  }
  return abs;
}

/** PATH aumentado para o spawn encontrar o mlx_whisper (~/.local/bin, homebrew). */
export function binPath(): string {
  const extra = [`${homedir()}/.local/bin`, '/opt/homebrew/bin', '/usr/local/bin'];
  return [...extra, process.env.PATH ?? ''].join(sep === '\\' ? ';' : ':');
}
