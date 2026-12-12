// Várias contas de WhatsApp (vários painéis) num servidor MCP só.
//
// A conta padrão é o trio WAC_CLOUD_URL / WAC_CLOUD_USER / WAC_CLOUD_PASS. As outras
// entram de dois jeitos, que podem ser combinados:
//   - na própria WAC_CLOUD_URL, depois do endereço principal, separadas por espaço ou
//     vírgula: "https://painel.exemplo.com pessoal=https://login:senha@outro.exemplo.com";
//   - em WAC_CONTAS, no mesmo formato "nome=https://login:senha@endereço", ou em JSON:
//     {"pessoal": {"url": "...", "user": "...", "pass": "..."}}.
// O primeiro formato existe porque a tela de plugins do Antigravity só tem os três
// campos do painel: quem tem mais de um WhatsApp acrescenta os outros no campo do endereço.
//
// Cada chamada de ferramenta roda dentro de `comConta`, e o acesso à nuvem (`cloud.ts`)
// lê a conta ativa daqui. Fora de uma chamada, vale a padrão.

import { AsyncLocalStorage } from 'node:async_hooks';

export interface Conta {
  nome: string;
  url: string;
  user?: string;
  pass?: string;
}

const NOME_PADRAO = 'principal';

/** Valor que não configura nada: vazio, marcador sem substituir ("${X}") ou "nenhuma". */
function vazio(v: string | undefined): boolean {
  const t = (v ?? '').trim();
  return !t || /^\$\{[^}]*\}$/.test(t) || /^(-|none|nenhuma|nenhum)$/i.test(t);
}

function semBarraFinal(url: string): string {
  return url.replace(/\/+$/, '');
}

/** Tira a credencial embutida numa URL de texto de erro: "https://u:p@h" vira "https://***@h". */
function mascararCredenciais(texto: string): string {
  return texto.replace(/([a-z][a-z0-9+.-]*:\/\/)[^/\s:@]+(?::[^/\s:@]*)?@/gi, '$1***@');
}

function nomeValido(nome: string): string {
  const n = nome.trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9_-]{0,39}$/.test(n)) {
    throw new Error(`nome de conta inválido: "${mascararCredenciais(nome)}" (use letras, números, - ou _)`);
  }
  return n;
}

/** URL de conta tem que ser http(s) com host — em qualquer forma (token, JSON, lista). */
function urlHttp(nome: string, bruto: string): URL {
  let u: URL;
  try {
    u = new URL(bruto);
  } catch {
    throw new Error(`endereço inválido na conta "${nome}" (comece com http:// ou https://)`);
  }
  if ((u.protocol !== 'http:' && u.protocol !== 'https:') || !u.hostname) {
    throw new Error(`endereço da conta "${nome}" precisa começar com http:// ou https://`);
  }
  return u;
}

/** "nome=https://login:senha@host" -> Conta. Sem "nome=", usa `nomeSeFaltar`. */
function contaDoToken(token: string, nomeSeFaltar?: string): Conta {
  const m = /^([^=\s]+)=(.+)$/.exec(token);
  const nome = m ? m[1] : nomeSeFaltar;
  const bruto = m ? m[2] : token;
  // Sem ecoar o token: ele pode carregar login:senha embutidos.
  if (!nome) throw new Error('conta extra sem nome (use nome=https://login:senha@endereço)');
  const u = urlHttp(nomeValido(nome), bruto);
  const user = u.username ? decodeURIComponent(u.username) : undefined;
  const pass = u.password ? decodeURIComponent(u.password) : undefined;
  u.username = '';
  u.password = '';
  return { nome: nomeValido(nome), url: semBarraFinal(u.toString()), user, pass };
}

function tokens(texto: string): string[] {
  return texto.split(/[\s,;]+/).map((t) => t.trim()).filter(Boolean);
}

function contasDoJson(texto: string): Conta[] {
  let dado: unknown;
  try {
    dado = JSON.parse(texto) as unknown;
  } catch {
    throw new Error('WAC_CONTAS em JSON inválido (não é JSON)');
  }
  if (!dado || typeof dado !== 'object') {
    throw new Error('WAC_CONTAS em JSON precisa ser um objeto ou uma lista de contas');
  }
  const lista: unknown[] = Array.isArray(dado)
    ? dado
    : Object.entries(dado as Record<string, unknown>).map(([nome, c]) => ({ nome, ...(c as Record<string, unknown>) }));
  return lista.map((c) => {
    if (!c || typeof c !== 'object' || Array.isArray(c)) {
      throw new Error('WAC_CONTAS em JSON precisa de um objeto em cada conta');
    }
    const rec = c as Record<string, unknown>;
    if (typeof rec.nome !== 'string' || typeof rec.url !== 'string') {
      throw new Error('WAC_CONTAS em JSON precisa de "nome" e "url" em cada conta');
    }
    const nome = nomeValido(rec.nome);
    const u = urlHttp(nome, rec.url);
    // Credencial embutida na URL do JSON vale como no token, se os campos próprios faltarem.
    const userUrl = u.username ? decodeURIComponent(u.username) : undefined;
    const passUrl = u.password ? decodeURIComponent(u.password) : undefined;
    u.username = '';
    u.password = '';
    return {
      nome,
      url: semBarraFinal(u.toString()),
      user: typeof rec.user === 'string' && rec.user ? rec.user : userUrl,
      pass: typeof rec.pass === 'string' && rec.pass ? rec.pass : passUrl,
    };
  });
}

/** Lê as contas das variáveis de ambiente. A primeira da lista é a padrão. */
export function lerContas(env: Record<string, string | undefined> = process.env): Conta[] {
  const contas: Conta[] = [];
  const nomePadrao = vazio(env.WAC_CONTA_NOME) ? NOME_PADRAO : (env.WAC_CONTA_NOME as string);

  if (!vazio(env.WAC_CLOUD_URL)) {
    try {
      const [principal, ...extras] = tokens(env.WAC_CLOUD_URL as string);
      const p = contaDoToken(principal, nomePadrao);
      contas.push({
        ...p,
        user: p.user ?? (vazio(env.WAC_CLOUD_USER) ? undefined : env.WAC_CLOUD_USER),
        pass: p.pass ?? (vazio(env.WAC_CLOUD_PASS) ? undefined : env.WAC_CLOUD_PASS),
      });
      for (const t of extras) contas.push(contaDoToken(t));
    } catch (e) {
      throw new Error(`WAC_CLOUD_URL inválido: ${mascararCredenciais(e instanceof Error ? e.message : String(e))}`);
    }
  }

  if (!vazio(env.WAC_CONTAS)) {
    try {
      const texto = (env.WAC_CONTAS as string).trim();
      const extras = /^[[{]/.test(texto) ? contasDoJson(texto) : tokens(texto).map((t) => contaDoToken(t));
      contas.push(...extras);
    } catch (e) {
      throw new Error(`WAC_CONTAS inválido: ${mascararCredenciais(e instanceof Error ? e.message : String(e))}`);
    }
  }

  const vistos = new Set<string>();
  for (const c of contas) {
    if (vistos.has(c.nome)) throw new Error(`contas repetidas em WAC_CLOUD_URL/WAC_CONTAS: "${c.nome}"`);
    vistos.add(c.nome);
  }
  return contas;
}

let memo: { chave: string; contas: Conta[]; erro: string | null } | null = null;

function carregarContas(): { contas: Conta[]; erro: string | null } {
  const e = process.env;
  const chave = [e.WAC_CLOUD_URL, e.WAC_CLOUD_USER, e.WAC_CLOUD_PASS, e.WAC_CONTAS, e.WAC_CONTA_NOME].join('\u0000');
  if (memo?.chave !== chave) {
    let lista: Conta[] = [];
    let erro: string | null = null;
    try {
      lista = lerContas(e);
    } catch (err) {
      // Erro de configuração não vira "sem contas" em silêncio: fica registrado para
      // `erroDeContas()` (quem chama nomeia a variável) e sai no log uma vez por config.
      erro = mascararCredenciais(err instanceof Error ? err.message : String(err));
      console.error(`[contas] configuração inválida — ${erro}`);
    }
    memo = { chave, contas: lista, erro };
  }
  return memo;
}

/** Contas configuradas agora (relê se as variáveis mudarem). Com a configuração inválida,
 *  devolve lista vazia — a causa está em `erroDeContas()`, nunca some em silêncio. */
export function contas(): Conta[] {
  return carregarContas().contas;
}

/**
 * Causa (sem credencial) de a configuração de contas estar inválida agora, ou null se está
 * ok — inclusive quando nada foi configurado (aí `contas()` é [] e isto é null). Com `env`
 * explícito, avalia aquele ambiente sem mexer no processo. É o gancho para as tools
 * nomearem WAC_CLOUD_URL/WAC_CONTAS em vez de concluírem que a linha não tem contas.
 */
export function erroDeContas(env?: Record<string, string | undefined>): string | null {
  if (env) {
    try {
      lerContas(env);
      return null;
    } catch (e) {
      return mascararCredenciais(e instanceof Error ? e.message : String(e));
    }
  }
  return carregarContas().erro;
}

const ativa = new AsyncLocalStorage<Conta>();

/** Conta da chamada em andamento; fora de uma chamada, a padrão. */
export function contaAtiva(): Conta | undefined {
  return ativa.getStore() ?? contas()[0];
}

/** Roda `fn` com a conta `nome` ativa (sem nome, a padrão). Nome desconhecido lança. */
export function comConta<T>(nome: string | undefined, fn: () => T): T {
  const lista = contas();
  const conta = nome ? lista.find((c) => c.nome === nome.trim().toLowerCase()) : lista[0];
  if (!conta) {
    const erro = erroDeContas();
    if (erro) throw new Error(`erro de configuração de contas: ${erro}`);
    const nomes = lista.map((c) => c.nome).join(', ') || 'nenhuma';
    throw new Error(`conta "${nome}" não existe (configuradas: ${nomes})`);
  }
  return ativa.run(conta, fn);
}
