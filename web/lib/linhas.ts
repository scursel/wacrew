import { existsSync, readFileSync, statSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { join, relative, resolve, sep } from 'node:path';
import { slugify } from './slug';

/**
 * Registro de linhas de WhatsApp (multi-linha). Ligado ao painel desde a
 * fatia 1 (leitura de dados por linha); as fatias seguintes consomem daqui.
 *
 * Desenho (L4-multilinha-design.md §2): um processo coletor por linha; o
 * painel agrega. A linha padrão mantém as chaves legadas byte a byte
 * (`<slug>`); as demais usam `<linha>--<slug>`. Sem `.linhas.json`, a linha
 * padrão é sintetizada e o comportamento é o de 1 linha de hoje.
 *
 * DATA_DIR e a porta de controle são DUPLICADOS localmente (em vez de
 * importar de `./paths`) de propósito: `paths.ts` importa este módulo (para
 * os caminhos por linha), então importar de volta criaria ciclo. Os valores
 * espelham `paths.ts` (DATA_DIR de WAC_DATA_DIR/path-data e a porta
 * WAC_CONTROL_PORT de CONTROL_URL).
 */

export const LINHA_PRINCIPAL_ID = 'principal';

/** Uma linha de WhatsApp da instalação (um número). */
export interface Linha {
  /** Estável, usado em chave e URL. /^[a-z0-9][a-z0-9-]{0,31}$/ */
  id: string;
  /** Rótulo exibido à equipe ("Vendas", "Oficina"). */
  rotulo: string;
  /** Token de cor do selo. */
  cor: string;
  /** Só os 4 últimos dígitos do número; '' = ainda desconhecido. NUNCA o número inteiro. */
  ultimos4: string;
  /** Porta do servidor de controle do coletor desta linha (única por linha). */
  controlPort: number;
  /** Relativo ao DATA_DIR do painel; '.' na linha padrão (legada, na raiz). */
  dataDir: string;
  /** Relativo ao DATA_DIR do painel ('../auth' = pasta auth do volume). */
  authDir: string;
  /** Relativo ao DATA_DIR do painel ('../groups.config.json'). */
  groupsConfig: string;
  /** Exatamente uma linha padrão por registro — é ela que fica com as chaves legadas. */
  padrao: boolean;
  ativa: boolean;
}

export interface RegistroLinhas {
  versao: 1;
  linhas: Linha[];
}

/** Par tipado de uma conversa: linha + slug puro dentro dela. */
export interface ChaveConversa {
  linha: string;
  slug: string;
}

/**
 * Id de linha: começa/termina alfanumérico, hífens simples entre partes.
 * `--` dentro do id e hífen final são recusados (F12): a chave separa no
 * primeiro `--`, então `a--b`/`oficina-` teriam a chave destruída em silêncio.
 */
const ID_RE = /^[a-z0-9][a-z0-9-]{0,30}[a-z0-9]$|^[a-z0-9]$/;
const SEPARADOR = '--';

/** Portas ocupadas por outros serviços da instalação (painel/transcritor): linha nelas entra em crash-loop. */
export function portasReservadasDoAmbiente(env: NodeJS.ProcessEnv = process.env): Set<number> {
  const reservadas = new Set<number>([3000, 4320]);
  for (const nome of ['PORT', 'WAC_TRANSCRIBE_PORT'] as const) {
    const n = Number(env[nome] ?? '');
    if (Number.isInteger(n) && n >= 1 && n <= 65535) reservadas.add(n);
  }
  return reservadas;
}

/** Id válido para montar chave (exportado para rotas/testes). */
export function idDeLinhaValido(id: string): boolean {
  return ID_RE.test(id) && id.length <= 32 && !id.includes(SEPARADOR) && !id.endsWith('-');
}

/** DATA_DIR do painel (espelha paths.ts:8-10; ver nota no cabeçalho). */
function dataDirDoPainel(base?: string): string {
  if (base) return resolve(base);
  return process.env.WAC_DATA_DIR
    ? resolve(process.env.WAC_DATA_DIR)
    : resolve(process.cwd(), '..', 'data');
}

/** Porta de controle padrão (espelha paths.ts:34: WAC_CONTROL_PORT ?? 4310). */
function portaPadraoDoAmbiente(): number {
  const bruto = process.env.WAC_CONTROL_PORT ?? process.env.CONTROL_PORT ?? '4310';
  const n = Number(bruto);
  return Number.isInteger(n) && n >= 1 && n <= 65535 ? n : 4310;
}

/** Arquivo do registro dentro do DATA_DIR do painel. */
export function caminhoRegistroLinhas(base = dataDirDoPainel()): string {
  return join(resolve(base), '.linhas.json');
}

/** Linha principal sintetizada: o comportamento atual de 1 linha, sem arquivo. */
export function linhaPrincipalSintetizada(): Linha {
  return {
    id: LINHA_PRINCIPAL_ID,
    rotulo: 'Principal',
    cor: 'accent',
    ultimos4: '',
    controlPort: portaPadraoDoAmbiente(),
    dataDir: '.',
    authDir: '../auth',
    groupsConfig: '../groups.config.json',
    padrao: true,
    ativa: true,
  };
}

export function registroSintetizado(): RegistroLinhas {
  return { versao: 1, linhas: [linhaPrincipalSintetizada()] };
}

function clonar(registro: RegistroLinhas): RegistroLinhas {
  return { versao: registro.versao, linhas: registro.linhas.map((l) => ({ ...l })) };
}

// ---------- leitura (com cache por mtime+size, como os demais leitores) ----------

const cache = new Map<string, { mtimeMs: number; size: number; valor: RegistroLinhas }>();

/**
 * Lê `.linhas.json` do DATA_DIR do painel. Sem o arquivo, devolve a linha
 * padrão sintetizada (instalação de 1 linha não muda nada). Arquivo presente
 * mas inválido lança erro legível — silenciosamente fingir 1 linha esconderia
 * um cadastro quebrado; quem chama decide o fallback.
 */
export async function lerLinhas(base?: string): Promise<RegistroLinhas> {
  const arq = caminhoRegistroLinhas(base);
  let st;
  try {
    st = await stat(arq);
  } catch {
    return registroSintetizado();
  }
  const hit = cache.get(arq);
  if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) return clonar(hit.valor);
  let bruto: unknown;
  try {
    bruto = JSON.parse(await readFile(arq, 'utf8'));
  } catch (e) {
    throw new Error(`registro de linhas inválido em ${arq}: JSON ilegível (${(e as Error).message})`);
  }
  const valor = validarRegistroLinhas(bruto);
  cache.set(arq, { mtimeMs: st.mtimeMs, size: st.size, valor });
  return clonar(valor);
}

const cacheSincrono = new Map<string, { mtimeMs: number; size: number; valor: RegistroLinhas }>();

/**
 * Versão síncrona (cache por mtime+size, um stat por chamada) para os
 * caminhos quentes que não são async (resolução de caminho/URL por linha em
 * paths.ts e nas rotas). Mesmo contrato do `lerLinhas`: sem arquivo =
 * sintetizado; arquivo inválido lança erro legível.
 */
export function lerLinhasSincrono(base?: string): RegistroLinhas {
  const arq = caminhoRegistroLinhas(base);
  let st;
  try {
    st = statSync(arq);
  } catch {
    return registroSintetizado();
  }
  const hit = cacheSincrono.get(arq);
  if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) return clonar(hit.valor);
  let bruto: unknown;
  try {
    bruto = JSON.parse(readFileSync(arq, 'utf8'));
  } catch (e) {
    throw new Error(`registro de linhas inválido em ${arq}: JSON ilegível (${(e as Error).message})`);
  }
  const valor = validarRegistroLinhas(bruto);
  cacheSincrono.set(arq, { mtimeMs: st.mtimeMs, size: st.size, valor });
  return clonar(valor);
}

// ---------- consultas de registro ----------

export function idDaLinhaPadrao(registro?: RegistroLinhas): string {
  return registro?.linhas.find((l) => l.padrao)?.id ?? LINHA_PRINCIPAL_ID;
}

export function linhaPadrao(registro?: RegistroLinhas): Linha {
  return registro?.linhas.find((l) => l.padrao) ?? linhaPrincipalSintetizada();
}

export function linhaPorId(id: string, registro?: RegistroLinhas): Linha | undefined {
  return registro?.linhas.find((l) => l.id === id);
}

export function linhasAtivas(registro: RegistroLinhas): Linha[] {
  return registro.linhas.filter((l) => l.ativa);
}

/** DATA_DIR absoluto da linha, sem sair do DATA_DIR do painel. */
function resolverDentro(base: string, relativo: string, rotulo: string): string {
  const abs = resolve(base, relativo);
  if (abs !== base && !abs.startsWith(base + sep)) {
    throw new Error(`${rotulo} "${relativo}" foge do DATA_DIR do painel`);
  }
  return abs;
}

/** Pasta de dados (absoluta) da linha. */
export function dataDirDaLinha(linha: Linha, base = dataDirDoPainel()): string {
  return resolverDentro(resolve(base), linha.dataDir, 'dataDir');
}

/**
 * Arquivo interno da linha (ex.: '.collector-status.json'), resolvido dentro
 * do dataDir dela. Nome com separador/`..` é recusado. Uso só de servidor —
 * quem expõe caminho ao cliente continua passando por safeDataPath (paths.ts).
 */
export function arquivoDaLinha(linha: Linha, nome: string, base = dataDirDoPainel()): string {
  if (!nome || nome.includes('/') || nome.includes('\\') || nome === '..' || nome === '.') {
    throw new Error(`nome de arquivo da linha inválido: "${nome}"`);
  }
  return join(dataDirDaLinha(linha, base), nome);
}

/** URL do servidor de controle da linha (só 127.0.0.1, como hoje). */
export function controlUrlDaLinha(id: string, registro?: RegistroLinhas): string {
  const linha = linhaPorId(id, registro) ?? (id === idDaLinhaPadrao(registro) ? linhaPadrao(registro) : undefined);
  if (!linha) throw new Error(`linha desconhecida: "${id}"`);
  return `http://127.0.0.1:${linha.controlPort}`;
}

// ---------- chave de conversa ----------

/**
 * Chave legível no disco/URL: padrão fica `<slug>` (legado, byte a byte);
 * as demais `<linha>--<slug>`. O `--` é seguro porque slugify colapsa
 * qualquer sequência não-alfanumérica num `-` simples (um slug nunca o tem).
 */
export function chaveDe(linha: string, slug: string, registro?: RegistroLinhas): string {
  if (!idDeLinhaValido(linha)) throw new Error(`id de linha inválido: "${linha}"`);
  const limpo = slugify(slug);
  return linha === idDaLinhaPadrao(registro) ? limpo : `${linha}${SEPARADOR}${limpo}`;
}

/**
 * Separa `<linha>--<slug>`. Sem `--` (ou com prefixo que não é linha
 * conhecida quando há registro) é a linha padrão com o slug inteiro.
 * Slug puro nunca contém `--`, então o primeiro `--` é o separador.
 */
export function separarChave(chave: string, registro?: RegistroLinhas): ChaveConversa {
  const idx = chave.indexOf(SEPARADOR);
  if (idx <= 0) return { linha: idDaLinhaPadrao(registro), slug: chave };
  const prefixo = chave.slice(0, idx);
  const conhecida =
    !registro || prefixo === LINHA_PRINCIPAL_ID || prefixo === idDaLinhaPadrao(registro) || !!linhaPorId(prefixo, registro);
  if (!conhecida) return { linha: idDaLinhaPadrao(registro), slug: chave };
  return { linha: prefixo, slug: chave.slice(idx + SEPARADOR.length) };
}

export function linhaDeChave(chave: string, registro?: RegistroLinhas): string {
  return separarChave(chave, registro).linha;
}

export function slugDeChave(chave: string, registro?: RegistroLinhas): string {
  return separarChave(chave, registro).slug;
}

/**
 * Normaliza entrada crua (chave composta, slug ou nome de grupo) para a
 * chave canônica. Substitui o `slugify(chave)` dos setters de triagem:
 * slugificar o inteiro destruiria `oficina--dm-123` virando `oficina-dm-123`.
 * Aqui o prefixo `<linha>--` é separado ANTES, só o slug é slugificado, e
 * nome cru de grupo ("Acme Corp") continua virando o slug legado.
 * Com registro, prefixo não cadastrado não é linha — cai no slug legado.
 * Sem registro, vale a heurística (prefixo com cara de id).
 */
export function normalizarChave(entrada: string, registro?: RegistroLinhas): string {
  const texto = entrada.trim();
  if (!texto) return slugify(texto);
  const idx = texto.indexOf(SEPARADOR);
  if (idx > 0) {
    const candidato = slugify(texto.slice(0, idx));
    const ehLinha =
      idDeLinhaValido(candidato) &&
      (!registro ||
        candidato === LINHA_PRINCIPAL_ID ||
        candidato === idDaLinhaPadrao(registro) ||
        !!linhaPorId(candidato, registro));
    if (ehLinha) {
      const slug = slugify(texto.slice(idx + SEPARADOR.length));
      return chaveDe(candidato, slug, registro);
    }
  }
  return slugify(texto);
}

/**
 * Outra linha em que este número já tem DM (fatias 9: aviso na nova conversa).
 * Procura a pasta `dm-<telefone>` com mensagens e, pelo sidecar da linha, o
 * `dm-<lid>` equivalente. Devolve a primeira outra linha ativa que casa.
 */
export function outraLinhaComDm(
  numero: string,
  linhaAtual: string,
  registro: RegistroLinhas,
  base: string,
): { linha: string; slug: string } | null {
  const digits = numero.replace(/\D/g, '');
  if (!digits) return null;
  const raiz = resolve(base);
  for (const linha of registro.linhas) {
    if (!linha.ativa || linha.id === linhaAtual) continue;
    const dir = resolve(raiz, linha.dataDir);
    if (existsSync(join(dir, `dm-${digits}`, 'messages.jsonl'))) {
      return { linha: linha.id, slug: `dm-${digits}` };
    }
    try {
      const sidecar = JSON.parse(readFileSync(join(dir, '.contacts.json'), 'utf8')) as {
        contacts?: Record<string, { phone?: string }>;
      };
      for (const [id, entry] of Object.entries(sidecar.contacts ?? {})) {
        if (entry?.phone === digits && existsSync(join(dir, `dm-${id}`, 'messages.jsonl'))) {
          return { linha: linha.id, slug: `dm-${id}` };
        }
      }
    } catch {
      /* sem sidecar na linha: só a pasta pelo telefone conta */
    }
  }
  return null;
}

// ---------- validação do registro ----------

function ehObjeto(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function absolutoDemais(v: string): boolean {
  return v.startsWith('/') || v.startsWith('\\') || /^[a-zA-Z]:[\\/]/.test(v) || v.includes('\0');
}

/**
 * Resolve `relativo` a partir de uma base fictícia de 2 níveis
 * (/painel/data) e diz se o resultado fica dentro do limite: `dentroDe`
 * níveis acima da base (0 = dentro dela; 1 = pode ir à raiz do volume).
 */
function dentroDoLimite(relativo: string, niveisAcima: number): boolean {
  const base = '/painel/data';
  const abs = resolve(base, relativo);
  const limite = niveisAcima === 0 ? base : '/painel';
  return abs === limite || abs.startsWith(limite + '/');
}

function normalizarRelativo(v: string): string {
  // resolve() colapsa '.'/'..' internos; relative() devolve o caminho limpo a
  // partir da base fictícia ('linhas/oficina', '../auth', '' quando é a base).
  const rel = relative('/painel/data', resolve('/painel/data', v));
  return rel ? rel.split(sep).join('/') : '.';
}

/** Valida/normaliza o JSON cru do registro; lança Error legível com todos os problemas. */
export function validarRegistroLinhas(bruto: unknown): RegistroLinhas {
  const erros: string[] = [];
  if (!ehObjeto(bruto)) throw new Error('registro de linhas inválido: esperado objeto { versao, linhas }');
  if (bruto.versao !== 1) erros.push(`versao deve ser 1 (veio ${JSON.stringify(bruto.versao)})`);
  if (!Array.isArray(bruto.linhas) || bruto.linhas.length === 0) {
    erros.push('linhas deve ser um array não vazio');
  }

  const linhas: Linha[] = [];
  const ids = new Map<string, number>();
  const portas = new Map<number, string>();
  const dataDirs = new Map<string, string>();
  const authDirs = new Map<string, string>();
  let padroes = 0;

  if (Array.isArray(bruto.linhas)) {
    bruto.linhas.forEach((item, i) => {
      const onde = `linhas[${i}]`;
      if (!ehObjeto(item)) {
        erros.push(`${onde}: esperado objeto`);
        return;
      }
      const id = typeof item.id === 'string' ? item.id : '';
      if (!idDeLinhaValido(id)) erros.push(`${onde}.id "${id}" inválido (use letras/dígitos e hífen simples, até 32, sem "--" nem hífen final)`);
      if (ids.has(id) && id) erros.push(`id duplicado: "${id}"`);

      const rotulo = typeof item.rotulo === 'string' ? item.rotulo.trim() : '';
      if (!rotulo) erros.push(`${onde} (${id || '?'}): rotulo obrigatório`);

      const cor = item.cor === undefined ? 'accent' : typeof item.cor === 'string' ? item.cor.trim() : '';
      if (!cor || /\s/.test(cor) || cor.length > 32) erros.push(`${onde} (${id}): cor inválida`);

      const ultimos4 = item.ultimos4 === undefined ? '' : typeof item.ultimos4 === 'string' ? item.ultimos4.trim() : 'x';
      if (!/^(\d{4})?$/.test(ultimos4)) erros.push(`${onde} (${id}): ultimos4 deve ser '' ou 4 dígitos`);

      const controlPort = item.controlPort;
      if (typeof controlPort !== 'number' || !Number.isInteger(controlPort) || controlPort < 1 || controlPort > 65535) {
        erros.push(`${onde} (${id}): controlPort deve ser inteiro entre 1 e 65535`);
      } else if (portasReservadasDoAmbiente().has(controlPort)) {
        // F11: porta do painel (3000/PORT) ou do transcritor (4320) — o filho
        // entraria em crash-loop de EADDRINUSE abrindo sessão a cada tentativa.
        erros.push(`${onde} (${id}): controlPort ${controlPort} é reservada (painel/transcritor) — escolha outra`);
      } else if (portas.has(controlPort)) {
        erros.push(`controlPort duplicada: ${controlPort} em "${portas.get(controlPort)}" e "${id}"`);
      } else portas.set(controlPort, id);

      const dataDir = typeof item.dataDir === 'string' ? item.dataDir.trim() : '';
      if (!dataDir || absolutoDemais(dataDir) || !dentroDoLimite(dataDir, 0)) {
        erros.push(`${onde} (${id}): dataDir "${dataDir}" deve ser relativo e dentro do DATA_DIR do painel (ex.: ".", "linhas/oficina")`);
      } else {
        const chaveDir = normalizarRelativo(dataDir);
        if (dataDirs.has(chaveDir)) erros.push(`dataDir duplicado: "${chaveDir}" em "${dataDirs.get(chaveDir)}" e "${id}"`);
        else dataDirs.set(chaveDir, id);
      }

      const authDir = typeof item.authDir === 'string' ? item.authDir.trim() : '';
      if (!authDir || absolutoDemais(authDir) || !dentroDoLimite(authDir, 1)) {
        erros.push(`${onde} (${id}): authDir "${authDir}" deve ser relativo e até um nível acima do DATA_DIR (ex.: "../auth", "../auth/oficina")`);
      } else {
        const chaveDir = normalizarRelativo(authDir);
        if (authDirs.has(chaveDir)) erros.push(`authDir duplicado: "${chaveDir}" (o mesmo número não pode ser conectado duas vezes)`);
        else authDirs.set(chaveDir, id);
      }

      const groupsConfig = typeof item.groupsConfig === 'string' ? item.groupsConfig.trim() : '';
      if (!groupsConfig || absolutoDemais(groupsConfig) || !dentroDoLimite(groupsConfig, 1) || !groupsConfig.endsWith('.json')) {
        erros.push(`${onde} (${id}): groupsConfig "${groupsConfig}" deve ser um .json relativo até um nível acima do DATA_DIR (ex.: "../groups.config.json")`);
      }

      const padraoBruto = item.padrao === undefined ? id === LINHA_PRINCIPAL_ID : item.padrao;
      if (typeof padraoBruto !== 'boolean') erros.push(`${onde} (${id}): padrao deve ser verdadeiro/falso`);
      const padrao = padraoBruto === true;
      if (padrao) {
        padroes += 1;
        if (dataDir && normalizarRelativo(dataDir) !== '.') {
          erros.push(`${onde} (${id}): a linha padrão precisa de dataDir "." (fica na raiz, com as chaves legadas)`);
        }
      }
      const ativaBruta = item.ativa === undefined ? true : item.ativa;
      if (typeof ativaBruta !== 'boolean') erros.push(`${onde} (${id}): ativa deve ser verdadeiro/falso`);

      ids.set(id, i);
      linhas.push({
        id,
        rotulo,
        cor,
        ultimos4,
        controlPort: typeof controlPort === 'number' ? controlPort : 0,
        dataDir: dataDir ? normalizarRelativo(dataDir) : dataDir,
        authDir: authDir ? normalizarRelativo(authDir) : authDir,
        groupsConfig: groupsConfig ? normalizarRelativo(groupsConfig) : groupsConfig,
        padrao,
        ativa: ativaBruta === true,
      });
    });
  }

  if (padroes !== 1) erros.push(`exatamente uma linha padrão (padrao) é obrigatória — veio ${padroes}`);

  if (erros.length > 0) throw new Error(`registro de linhas inválido: ${erros.join('; ')}`);
  return { versao: 1, linhas };
}
