import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { serializarPorArquivo, writeJsonAtomic } from '../json-store';
import { DATA_DIR } from '../paths';

/**
 * Limite de tentativas das portas de entrada (senha e pedido de código por e-mail), em
 * janela deslizante: cada chave guarda os instantes das tentativas que contaram, e a
 * tentativa nova só passa se nenhuma regra estourou. Conferir e contar acontecem numa
 * operação só, na fila do arquivo: uma rajada paralela não passa toda pela checagem
 * antes de a primeira contar.
 *
 * Chaves são hash (login e IP nunca ficam em claro no disco). O estado vive em
 * DATA_DIR/.login-limites.json (0600, escrita atômica) e sobrevive a reinício.
 * Arquivo ausente ou corrompido começa vazio, como o dos códigos: o limite falha
 * aberto, nunca tranca o painel.
 *
 * IP vem do último salto do x-forwarded-for, o que o proxy de borda anexou. Acesso
 * direto à porta do Next deixa o cliente escolher esse cabeçalho (o Next só o
 * preenche quando vem vazio), então o limite por IP sozinho não segura um atacante
 * que forja o cabeçalho: por isso a senha também conta por login, e o código por
 * e-mail tem teto global.
 */

export interface Regra {
  chave: string;
  max: number;
  janelaMs: number;
}
export type EstadoLimites = Record<string, number[]>;

/** Teto de chaves no arquivo: IPs forjados não incham o estado sem fim. */
export const MAX_CHAVES = 5_000;
/** Nada fica no estado por mais que isso, seja qual for a regra. */
const JANELA_MAX_MS = 24 * 60 * 60_000;

export const LIMITE_SENHA = {
  /** O caso de quem erra a própria senha: poucas tentativas do mesmo lugar. */
  porLoginIp: 5,
  /** Um IP chutando senha em vários logins. */
  porIp: 20,
  /** Força bruta distribuída num login só (IPs variados ou forjados). */
  porLogin: 30,
  janelaMs: 15 * 60_000,
} as const;

export const LIMITE_CODIGO = {
  porIp: 5,
  /** Teto do painel inteiro, para quem forja IP: some com a fila de e-mails de terceiros. */
  global: 30,
  janelaMs: 10 * 60_000,
} as const;

export function chaveDe(...partes: string[]): string {
  return createHash('sha256').update(partes.join('\u0000')).digest('base64url').slice(0, 22);
}

export function ipDoPedido(headers: Headers): string {
  const xff = headers.get('x-forwarded-for');
  const ultimo = xff?.split(',').at(-1)?.trim();
  const ip = ultimo || headers.get('x-real-ip')?.trim() || 'desconhecido';
  return ip.slice(0, 64);
}

const loginNormal = (login: string) => login.trim().toLowerCase().slice(0, 256);

export function regrasDaSenha(login: string, ip: string): Regra[] {
  const l = loginNormal(login);
  const { janelaMs } = LIMITE_SENHA;
  return [
    { chave: chaveDe('senha', 'login-ip', l, ip), max: LIMITE_SENHA.porLoginIp, janelaMs },
    { chave: chaveDe('senha', 'ip', ip), max: LIMITE_SENHA.porIp, janelaMs },
    { chave: chaveDe('senha', 'login', l), max: LIMITE_SENHA.porLogin, janelaMs },
  ];
}

export function regrasDoCodigo(ip: string): Regra[] {
  const { janelaMs } = LIMITE_CODIGO;
  return [
    { chave: chaveDe('codigo', 'ip', ip), max: LIMITE_CODIGO.porIp, janelaMs },
    { chave: chaveDe('codigo', 'global'), max: LIMITE_CODIGO.global, janelaMs },
  ];
}

const daChave = (estado: EstadoLimites, chave: string): number[] => (Object.hasOwn(estado, chave) ? estado[chave]! : []);

/** Tira o que passou da janela máxima e, se sobrar chave demais, as mais paradas. */
function limpar(estado: EstadoLimites, agora: number): EstadoLimites {
  const vivas: [string, number[]][] = [];
  for (const [chave, lista] of Object.entries(estado)) {
    const recentes = lista.filter((t) => agora - t < JANELA_MAX_MS);
    if (recentes.length) vivas.push([chave, recentes]);
  }
  if (vivas.length > MAX_CHAVES) {
    vivas.sort((a, b) => Math.max(...b[1]) - Math.max(...a[1]));
    vivas.length = MAX_CHAVES;
  }
  const out: EstadoLimites = {};
  for (const [chave, lista] of vivas) Object.defineProperty(out, chave, { value: lista, enumerable: true, writable: true, configurable: true });
  return out;
}

function comChave(estado: EstadoLimites, chave: string, lista: number[]): EstadoLimites {
  const out: EstadoLimites = { ...estado };
  if (lista.length) Object.defineProperty(out, chave, { value: lista, enumerable: true, writable: true, configurable: true });
  else delete out[chave];
  return out;
}

/**
 * Confere e conta numa tacada: se alguma regra está no teto, recusa com quanto falta
 * para abrir vaga (e a recusa não conta, para a espera não crescer com insistência);
 * senão, a tentativa entra em todas as chaves.
 */
export function reservar(
  estado: EstadoLimites,
  regras: Regra[],
  agora: number,
): { ok: true; estado: EstadoLimites } | { ok: false; esperaMs: number; estado: EstadoLimites } {
  let limpo = limpar(estado, agora);
  let espera = 0;
  for (const r of regras) {
    const dentro = daChave(limpo, r.chave)
      .filter((t) => agora - t < r.janelaMs)
      .sort((a, b) => a - b);
    if (dentro.length >= r.max) {
      // A vaga abre quando sai a tentativa que deixa o resto abaixo do teto.
      const sai = dentro[dentro.length - r.max]!;
      espera = Math.max(espera, sai + r.janelaMs - agora);
    }
  }
  if (espera > 0) return { ok: false, esperaMs: espera, estado: limpo };
  for (const r of regras) limpo = comChave(limpo, r.chave, [...daChave(limpo, r.chave), agora]);
  return { ok: true, estado: limpar(limpo, agora) };
}

/**
 * Acertou a senha: zera login+IP e login (quem acertou é o dono da conta) e tira do
 * IP só a tentativa que acertou. As falhas anteriores do IP ficam: entrar na própria
 * conta não pode limpar o rastro de chutes na conta de outro.
 */
export function sucessoNaSenha(estado: EstadoLimites, login: string, ip: string, quando: number): EstadoLimites {
  const [loginIp, porIp, porLogin] = regrasDaSenha(login, ip).map((r) => r.chave) as [string, string, string];
  let out = comChave(estado, loginIp, []);
  out = comChave(out, porLogin, []);
  const doIp = [...daChave(out, porIp)];
  const i = doIp.lastIndexOf(quando);
  if (i >= 0) doIp.splice(i, 1);
  return comChave(out, porIp, doIp);
}

const numeros = (v: unknown): v is number[] => Array.isArray(v) && v.every((n) => typeof n === 'number' && Number.isFinite(n));

/** Estado lido do disco: só listas de instantes; o resto é descartado. */
export function estadoDosLimites(bruto: unknown): EstadoLimites {
  const out: EstadoLimites = {};
  if (!bruto || typeof bruto !== 'object' || Array.isArray(bruto)) return out;
  for (const [chave, lista] of Object.entries(bruto)) {
    if (numeros(lista)) Object.defineProperty(out, chave, { value: lista, enumerable: true, writable: true, configurable: true });
  }
  return out;
}

const ARQUIVO = () => join(DATA_DIR, '.login-limites.json');

/** Lê, altera e grava o estado dos limites, um pedido de cada vez. */
export function comLimites<T>(fn: (estado: EstadoLimites) => { estado: EstadoLimites; resultado: T }): Promise<T> {
  const arquivo = ARQUIVO();
  return serializarPorArquivo(arquivo, async () => {
    let estado: EstadoLimites = {};
    try {
      estado = estadoDosLimites(JSON.parse(await readFile(arquivo, 'utf8')));
    } catch {
      // ausente ou corrompido: começa vazio
    }
    const { estado: novo, resultado } = fn(estado);
    await writeJsonAtomic(arquivo, novo, { mode: 0o600 });
    return resultado;
  });
}

const segundos = (ms: number) => Math.max(1, Math.ceil(ms / 1000));

export type Reserva = { login: string; ip: string; em: number };
export type Bloqueio = { ok: false; retryAfterS: number };

/** Antes de conferir a senha: conta a tentativa ou diz quantos segundos esperar. */
export function tentarSenha(login: string, ip: string, agora = Date.now()): Promise<{ ok: true; reserva: Reserva } | Bloqueio> {
  return comLimites<{ ok: true; reserva: Reserva } | Bloqueio>((estado) => {
    const r = reservar(estado, regrasDaSenha(login, ip), agora);
    return r.ok
      ? { estado: r.estado, resultado: { ok: true, reserva: { login, ip, em: agora } } }
      : { estado: r.estado, resultado: { ok: false, retryAfterS: segundos(r.esperaMs) } };
  });
}

/** Senha certa: a tentativa reservada deixa de contar como falha. */
export function senhaCerta(reserva: Reserva): Promise<void> {
  return comLimites((estado) => ({ estado: sucessoNaSenha(estado, reserva.login, reserva.ip, reserva.em), resultado: undefined }));
}

/** Antes de olhar o e-mail pedido: conta o pedido no IP e no total. */
export function pedirCodigo(ip: string, agora = Date.now()): Promise<{ ok: true } | Bloqueio> {
  return comLimites<{ ok: true } | Bloqueio>((estado) => {
    const r = reservar(estado, regrasDoCodigo(ip), agora);
    return r.ok
      ? { estado: r.estado, resultado: { ok: true } }
      : { estado: r.estado, resultado: { ok: false, retryAfterS: segundos(r.esperaMs) } };
  });
}
