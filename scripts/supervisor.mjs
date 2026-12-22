#!/usr/bin/env node
/**
 * Supervisor multi-linha (fatia 5): sobe o painel + 1 coletor por linha do
 * registro `.linhas.json`, reinicia SÓ o filho que caiu (backoff por filho),
 * repassa sinais, observa o registro e sobe/para coletores de linha
 * criada/desativada. Um container só, sem dependências novas.
 *
 * Ligado ao entrypoint/Dockerfile/compose/package.json (start:cloud):
 * é o processo que o container sobe; sob tini (PID 1) recolhe os netos.
 *
 * Comandos (injetáveis para teste):
 *   COLLECTOR_CMD  default "node dist/index.js"
 *   PANEL_CMD      default "npm --prefix web run start"; '' desliga o painel
 *
 * Sem `.linhas.json`, sobe exatamente 1 coletor com as envs de hoje
 * (AUTH_DIR/DATA_DIR/GROUPS_CONFIG/CONTROL_PORT do ambiente, com os defaults
 * atuais). Com registro, cada linha ativa recebe AUTH_DIR/DATA_DIR/
 * GROUPS_CONFIG/CONTROL_PORT resolvidos (absolutos) a partir do desenho em
 * web/lib/linhas.ts, mais WAC_LINHA_ID=<id>.
 *
 * Ajustes (ms): SUPERVISOR_STAGGER_MS (1000), SUPERVISOR_BACKOFF_BASE_MS
 * (1000), SUPERVISOR_BACKOFF_MAX_MS (30000), SUPERVISOR_STABLE_MS (10000 —
 * filho vivo por mais que isso zera o backoff), SUPERVISOR_POLL_MS (1000, 0
 * desliga), SUPERVISOR_WATCH_DEBOUNCE_MS (200), SUPERVISOR_SHUTDOWN_TIMEOUT_MS
 * (10000, depois SIGKILL). Lock exclusivo em <DATA_DIR>/.supervisor.lock
 * (SUPERVISOR_LOCK_FILE sobrescreve o caminho).
 *
 * A leitura/validação do registro aqui espelha, de forma tolerante por
 * linha, `validarRegistroLinhas` de web/lib/linhas.ts — manter em sincronia.
 * Linha inválida/duplicada é pulada com log; registro sem nenhuma linha
 * válida cai para a principal sintetizada das envs (o painel de 1 linha
 * continua de pé em vez de derrubar o container).
 */
import { spawn } from 'node:child_process';
import { closeSync, existsSync, linkSync, mkdirSync, openSync, readFileSync, realpathSync, unlinkSync, watch, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const RAIZ_REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');

// Espelha `idDeLinhaValido` de web/lib/linhas.ts (F12): sem `--`, sem hífen final.
const ID_RE = /^[a-z0-9][a-z0-9-]{0,30}[a-z0-9]$|^[a-z0-9]$/;
function idDeLinhaValido(id) {
  return ID_RE.test(id) && id.length <= 32 && !id.includes('--') && !id.endsWith('-');
}

/** Portas do painel/transcritor (F11): linha nelas = crash-loop. Espelha linhas.ts. */
function portasReservadas(env = process.env) {
  const reservadas = new Set([3000, 4320]);
  for (const nome of ['PORT', 'WAC_TRANSCRIBE_PORT']) {
    const n = Number(env[nome] ?? '');
    if (Number.isInteger(n) && n >= 1 && n <= 65535) reservadas.add(n);
  }
  return reservadas;
}

/**
 * Envs dos arquivos GLOBAIS do painel injetadas em TODO filho (F6/F7):
 * triagem, equipe, push/VAPID, CRM/opt-out, expediente e onde a mídia
 * temporária (`responder_midia` remoto) pode morar. Sem isto, o filho da
 * 2ª linha lê os arquivos (vazios) do DATA_DIR dele.
 */
function envsGlobaisDoPainel(dataDirPainel) {
  return {
    WAC_TRIAGE_FILE: join(dataDirPainel, '.triage.json'),
    WAC_TEAM_FILE: join(dataDirPainel, '.team.json'),
    WAC_PUSH_SUBS_FILE: join(dataDirPainel, '.push-subscriptions.json'),
    WAC_VAPID_FILE: join(dataDirPainel, '.vapid-keys.json'),
    WAC_CRM_FILE: join(dataDirPainel, '.contatos-crm.json'),
    WAC_EXPEDIENTE_FILE: join(dataDirPainel, 'expediente.json'),
    WAC_WEBHOOKS_FILE: join(dataDirPainel, '.webhooks.json'),
    CONTROL_ALLOWED_DIRS: dataDirPainel,
  };
}

function inteiroDoAmbiente(nome, padrao) {
  const n = Number(process.env[nome]);
  return Number.isFinite(n) && n >= 0 ? Math.trunc(n) : padrao;
}

/** Divide um comando em tokens respeitando aspas simples/duplas e `\`. */
export function dividirComando(cmd) {
  const tokens = [];
  let atual = '';
  let temToken = false;
  let aspa = null;
  for (let i = 0; i < cmd.length; i += 1) {
    const c = cmd[i];
    if (aspa) {
      if (c === aspa) aspa = null;
      else atual += c;
    } else if (c === '"' || c === "'") {
      aspa = c;
      temToken = true;
    } else if (c === '\\' && i + 1 < cmd.length) {
      atual += cmd[i + 1];
      i += 1;
      temToken = true;
    } else if (/\s/.test(c)) {
      if (temToken || atual) {
        tokens.push(atual);
        atual = '';
        temToken = false;
      }
    } else {
      atual += c;
      temToken = true;
    }
  }
  if (aspa) throw new Error(`aspa não fechada no comando: ${cmd}`);
  if (temToken || atual) tokens.push(atual);
  return tokens;
}

function ehObjeto(v) {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function dentroDe(abs, base) {
  return abs === base || abs.startsWith(base + sep);
}

/**
 * Analisa o JSON cru do registro de forma tolerante: devolve as linhas
 * válidas (com caminhos relativos crus) e a lista de erros legíveis.
 * Duplicata (id/porta/dataDir/authDir) pula a linha posterior.
 */
export function analisarRegistro(bruto, env = process.env) {
  const erros = [];
  if (!ehObjeto(bruto)) return { linhas: [], erros: ['registro não é um objeto'] };
  if (bruto.versao !== 1) erros.push(`versao deve ser 1 (veio ${JSON.stringify(bruto.versao)})`);
  if (!Array.isArray(bruto.linhas)) {
    erros.push('linhas deve ser um array');
    return { linhas: [], erros };
  }
  const ids = new Set();
  const portas = new Set();
  const dataDirs = new Set();
  const authDirs = new Set();
  const linhas = [];
  let padroes = 0;

  bruto.linhas.forEach((item, i) => {
    const onde = `linhas[${i}]`;
    if (!ehObjeto(item)) {
      erros.push(`${onde}: esperado objeto`);
      return;
    }
    const id = typeof item.id === 'string' ? item.id : '';
    if (!idDeLinhaValido(id)) {
      erros.push(`${onde}.id "${id}" inválido`);
      return;
    }
    // Mesma validação do painel (F10): rótulo/cor/ultimos4 obrigatórios quando presentes.
    if (typeof item.rotulo !== 'string' || !item.rotulo.trim()) {
      erros.push(`${onde} (${id}): rotulo obrigatório`);
      return;
    }
    if (item.cor !== undefined && (typeof item.cor !== 'string' || !item.cor.trim() || /\s/.test(item.cor) || item.cor.length > 32)) {
      erros.push(`${onde} (${id}): cor inválida`);
      return;
    }
    if (item.ultimos4 !== undefined && (typeof item.ultimos4 !== 'string' || !/^(\d{4})?$/.test(item.ultimos4.trim()))) {
      erros.push(`${onde} (${id}): ultimos4 deve ser '' ou 4 dígitos`);
      return;
    }
    if (ids.has(id)) {
      erros.push(`id duplicado: "${id}"`);
      return;
    }
    const controlPort = item.controlPort;
    if (typeof controlPort !== 'number' || !Number.isInteger(controlPort) || controlPort < 1 || controlPort > 65535) {
      erros.push(`${onde} (${id}): controlPort inválida`);
      return;
    }
    if (portas.has(controlPort)) {
      erros.push(`controlPort duplicada: ${controlPort} ("${id}" pulada)`);
      return;
    }
    if (portasReservadas(env).has(controlPort)) {
      erros.push(`${onde} (${id}): controlPort ${controlPort} é reservada (painel/transcritor)`);
      return;
    }
    const relValido = (v, niveis) =>
      typeof v === 'string' && v.trim() !== '' && !isAbsolute(v) && !v.includes('\0') &&
      dentroDe(resolve('/painel/data', v), niveis === 0 ? '/painel/data' : '/painel');
    const dataDir = typeof item.dataDir === 'string' ? item.dataDir.trim() : '';
    const authDir = typeof item.authDir === 'string' ? item.authDir.trim() : '';
    const groupsConfig = typeof item.groupsConfig === 'string' ? item.groupsConfig.trim() : '';
    if (!relValido(dataDir, 0)) {
      erros.push(`${onde} (${id}): dataDir "${dataDir}" deve ficar dentro do DATA_DIR do painel`);
      return;
    }
    if (item.padrao === true && resolve('/base/data', dataDir) !== '/base/data') {
      erros.push(`${onde} (${id}): linha padrão fora da raiz — dataDir precisa ser "."`);
      return;
    }
    if (!relValido(authDir, 1)) {
      erros.push(`${onde} (${id}): authDir "${authDir}" inválido (relativo, até um nível acima)`);
      return;
    }
    if (!relValido(groupsConfig, 1) || !groupsConfig.endsWith('.json')) {
      erros.push(`${onde} (${id}): groupsConfig "${groupsConfig}" inválido`);
      return;
    }
    const chaveData = resolve('/base/data', dataDir);
    const chaveAuth = resolve('/base/data', authDir);
    if (dataDirs.has(chaveData)) {
      erros.push(`${onde} (${id}): dataDir duplicado`);
      return;
    }
    if (authDirs.has(chaveAuth)) {
      erros.push(`${onde} (${id}): authDir duplicado`);
      return;
    }
    ids.add(id);
    portas.add(controlPort);
    dataDirs.add(chaveData);
    authDirs.add(chaveAuth);
    if (item.padrao === true) padroes += 1;
    linhas.push({
      id,
      rotulo: typeof item.rotulo === 'string' ? item.rotulo : id,
      controlPort,
      dataDir,
      authDir,
      groupsConfig,
      padrao: item.padrao === true,
      ativa: item.ativa === undefined ? true : item.ativa === true,
    });
  });
  if (linhas.length > 0 && padroes !== 1) {
    erros.push(`exatamente uma linha padrão era esperada — veio ${padroes} (seguindo com as linhas válidas)`);
  }
  return { linhas, erros };
}

/** DATA_DIR do painel: WAC_DATA_DIR ?? DATA_DIR ?? <raiz>/data. */
export function dataDirPainelDoAmbiente(env = process.env) {
  return resolve(env.WAC_DATA_DIR || env.DATA_DIR || join(RAIZ_REPO, 'data'));
}

/** Coletor da instalação legada de 1 linha: as envs de hoje, como estão. */
function coletorPadraoDoAmbiente(env, dataDirPainel) {
  return {
    id: 'principal',
    padrao: true,
    env: {
      // F12: sem env, os defaults relativos ao CWD (RAIZ_REPO) de sempre —
      // `auth`/`groups.config.json` ao lado do repo, não do DATA_DIR custom.
      AUTH_DIR: env.AUTH_DIR || resolve(RAIZ_REPO, 'auth'),
      DATA_DIR: env.DATA_DIR || dataDirPainel,
      GROUPS_CONFIG: env.GROUPS_CONFIG || env.WAC_GROUPS_CONFIG || resolve(RAIZ_REPO, 'groups.config.json'),
      CONTROL_PORT: String(env.WAC_CONTROL_PORT || env.CONTROL_PORT || 4310),
      WAC_LINHA_ID: 'principal',
      WAC_LINHA_PADRAO_ID: 'principal',
      ...envsGlobaisDoPainel(dataDirPainel),
    },
  };
}

/**
 * Plano atual: lê o registro (se houver) e devolve os coletores ativos com
 * env resolvida. `conteudo` é o texto cru do arquivo ('' se não existe) —
 * serve de chave de mudança para não logar erros repetidos.
 */
export function planoAtual(env = process.env) {
  const dataDirPainel = dataDirPainelDoAmbiente(env);
  const caminho = join(dataDirPainel, '.linhas.json');
  if (!existsSync(caminho)) {
    return { dataDirPainel, caminhoRegistro: caminho, conteudo: '', origem: 'ambiente', erros: [], coletores: [coletorPadraoDoAmbiente(env, dataDirPainel)] };
  }
  let bruto;
  let conteudo;
  try {
    conteudo = readFileSync(caminho, 'utf8');
    bruto = JSON.parse(conteudo);
  } catch (e) {
    return {
      dataDirPainel, caminhoRegistro: caminho, conteudo: conteudo ?? '<ilegível>', origem: 'ambiente',
      erros: [`registro ilegível em ${caminho}: ${e.message} — usando a linha principal do ambiente`],
      coletores: [coletorPadraoDoAmbiente(env, dataDirPainel)],
    };
  }
  const { linhas, erros } = analisarRegistro(bruto, env);
  if (linhas.length === 0 || erros.length > 0) {
    // F10: MESMA validação do painel — qualquer erro no arquivo derruba o
    // registro inteiro para a principal do ambiente, DECLARADAMENTE (com log).
    // Manter linhas "válidas" aqui enquanto o painel responde 503 criaria
    // duas visões da instalação; corrigir o arquivo volta tudo ao normal.
    return {
      dataDirPainel, caminhoRegistro: caminho, conteudo, origem: 'ambiente',
      erros: [...erros, 'registro inválido (mesma validação do painel) — usando só a linha principal do ambiente'],
      coletores: [coletorPadraoDoAmbiente(env, dataDirPainel)],
    };
  }
  const coletores = [];
  const errosFinais = [...erros];
  const padraoId = linhas.find((x) => x.padrao)?.id ?? 'principal';
  const globais = envsGlobaisDoPainel(dataDirPainel);
  for (const l of linhas.filter((x) => x.ativa)) {
    const env = {
      AUTH_DIR: resolve(dataDirPainel, l.authDir),
      DATA_DIR: resolve(dataDirPainel, l.dataDir),
      GROUPS_CONFIG: resolve(dataDirPainel, l.groupsConfig),
      CONTROL_PORT: String(l.controlPort),
      WAC_LINHA_ID: l.id,
      WAC_LINHA_PADRAO_ID: padraoId,
      ...globais,
    };
    // Contenção lexical não vê symlink: um elo dentro do volume apontando para
    // fora furaria a fronteira. Caminho existente precisa continuar dentro
    // (dataDir dentro do DATA_DIR do painel; auth/groups até um nível acima).
    const foraPorRealpath = (abs, base) => {
      try {
        return !dentroDe(realpathSync(abs), realpathSync(base));
      } catch {
        return false; // ainda não existe: nada a conter agora
      }
    };
    const baseAuth = dirname(dataDirPainel);
    if (
      foraPorRealpath(env.DATA_DIR, dataDirPainel) ||
      foraPorRealpath(env.AUTH_DIR, baseAuth) ||
      foraPorRealpath(env.GROUPS_CONFIG, baseAuth)
    ) {
      errosFinais.push(`linha ${l.id}: caminho real (symlink) fora do volume esperado — pulada`);
      continue;
    }
    coletores.push({ id: l.id, padrao: l.padrao, env });
  }
  return { dataDirPainel, caminhoRegistro: caminho, conteudo, origem: 'registro', erros: errosFinais, coletores };
}

// ---------- lock de instância única ----------

/** Início do processo (jiffies desde o boot, campo 22 do /proc/<pid>/stat); '' se ilegível. */
function inicioDe(pid) {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
    const fim = stat.lastIndexOf(')');
    return stat.slice(fim + 2).split(' ')[19] ?? '';
  } catch {
    return '';
  }
}

/**
 * Lock exclusivo por arquivo com detecção de dono morto (pid + início). Devolve a liberação.
 * F11: aquisição via `link()` de temporário JÁ preenchido — publicar é atômico,
 * sem janela de arquivo vazio entre `open(wx)` e a escrita (que deixava um
 * segundo supervisor ler "dono NaN" e apagar o lock do primeiro).
 * Nota: o lock é só entre supervisores; um `node dist/index.js` manual (dev)
 * na mesma sessão não é barrado por aqui.
 */
export function adquirirLock(arquivo) {
  mkdirSync(dirname(arquivo), { recursive: true });
  const meuToken = `${process.pid} ${inicioDe(process.pid)}`;
  const liberar = () => {
    try {
      if (readFileSync(arquivo, 'utf8').trim() === meuToken.trim()) unlinkSync(arquivo);
    } catch { /* já saiu */ }
  };
  for (let tentativa = 0; tentativa < 3; tentativa += 1) {
    const tmpLock = `${arquivo}.tmp-${process.pid}-${Date.now()}`;
    try {
      const fd = openSync(tmpLock, 'wx');
      writeFileSync(fd, `${meuToken}\n`);
      closeSync(fd);
      try {
        linkSync(tmpLock, arquivo);
      } finally {
        try { unlinkSync(tmpLock); } catch { /* temporário */ }
      }
      return liberar;
    } catch (e) {
      try { unlinkSync(tmpLock); } catch { /* temporário */ }
      if (e.code !== 'EEXIST') throw e;
      let dono = NaN;
      let inicioDono = '';
      try {
        const [p, ini] = readFileSync(arquivo, 'utf8').trim().split(/\s+/);
        dono = Number(p);
        inicioDono = ini ?? '';
      } catch { /* dono sumiu */ }
      let vivo = false;
      // O lock sobrevive ao volume entre VIDAS do container, e a sequência de boot
      // é determinística: o supervisor novo pode receber o MESMO pid do anterior
      // (achado no smoke: pid 7 nas duas vidas — o kill(0) acertava ele mesmo).
      // Dono vivo de verdade = outro pid, vivo, cmdline de supervisor e, quando o
      // lock grava o início, o mesmo processo (starttime confere).
      if (Number.isInteger(dono) && dono > 0 && dono !== process.pid) {
        try { process.kill(dono, 0); vivo = true; } catch { vivo = false; }
        if (vivo) {
          try {
            const cmdline = readFileSync(`/proc/${dono}/cmdline`, 'utf8');
            vivo = cmdline.includes('supervisor.mjs');
          } catch { /* sem /proc legível: vale o kill 0 */ }
        }
        if (vivo && inicioDono) {
          vivo = inicioDe(dono) === inicioDono;
        }
      }
      if (vivo) {
        throw new Error(`já existe um supervisor para ${dirname(arquivo)} (pid ${dono}) — lock em ${arquivo}`);
      }
      try { unlinkSync(arquivo); } catch { /* corrida com outro supervisor */ }
    }
  }
  throw new Error(`não consegui adquirir o lock em ${arquivo}`);
}

// ---------- supervisor ----------

function serialDe(spec) {
  const env = Object.keys(spec.env).sort().map((k) => `${k}=${spec.env[k]}`).join('\n');
  return `${spec.cmd.join(' ')}\npadrao=${spec.padrao === true}\n${env}`;
}

export function main() {
  const plano0 = planoAtual();
  const dataDirPainel = plano0.dataDirPainel;
  mkdirSync(dataDirPainel, { recursive: true });

  const lockArquivo = process.env.SUPERVISOR_LOCK_FILE
    ? resolve(process.env.SUPERVISOR_LOCK_FILE)
    : join(dataDirPainel, '.supervisor.lock');
  let liberarLock;
  try {
    liberarLock = adquirirLock(lockArquivo);
  } catch (e) {
    console.error(`[supervisor] ${e.message}`);
    process.exit(1);
  }

  const coletorCmdBruto = process.env.COLLECTOR_CMD ?? 'node dist/index.js';
  const painelCmdBruto = process.env.PANEL_CMD ?? 'npm --prefix web run start';
  let coletorCmd;
  let painelCmd;
  try {
    coletorCmd = dividirComando(coletorCmdBruto);
    painelCmd = painelCmdBruto.trim() === '' ? [] : dividirComando(painelCmdBruto);
  } catch (e) {
    console.error(`[supervisor] comando inválido: ${e.message}`);
    liberarLock();
    process.exit(1);
  }
  if (coletorCmd.length === 0) {
    console.error('[supervisor] COLLECTOR_CMD vazio — nada para supervisionar');
    liberarLock();
    process.exit(1);
  }
  if (painelCmd.length === 0) console.log('[supervisor] painel desligado (PANEL_CMD vazio)');

  const STAGGER = inteiroDoAmbiente('SUPERVISOR_STAGGER_MS', 1000);
  const BACKOFF_BASE = inteiroDoAmbiente('SUPERVISOR_BACKOFF_BASE_MS', 1000);
  const BACKOFF_MAX = inteiroDoAmbiente('SUPERVISOR_BACKOFF_MAX_MS', 30000);
  const ESTAVEL = inteiroDoAmbiente('SUPERVISOR_STABLE_MS', 10000);
  const POLL = inteiroDoAmbiente('SUPERVISOR_POLL_MS', 1000);
  const DEBOUNCE = inteiroDoAmbiente('SUPERVISOR_WATCH_DEBOUNCE_MS', 200);
  // O coletor tem shutdown próprio de 10s; dar 15s evita SIGKILL antes do flush.
  const SHUTDOWN_TIMEOUT = inteiroDoAmbiente('SUPERVISOR_SHUTDOWN_TIMEOUT_MS', 15000);

  let encerrando = false;
  /** key -> {spec, serial, child, tentativas, iniciadoEm, timer, intencional, pendente, resolverSaida} */
  const filhos = new Map();
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function matarGrupo(child, sinal) {
    if (!child || child.pid === undefined) return;
    try {
      process.kill(-child.pid, sinal);
    } catch {
      try { child.kill(sinal); } catch { /* já morreu */ }
    }
  }

  function iniciarFilho(key, spec) {
    let entrada = filhos.get(key);
    if (!entrada) {
      entrada = { tentativas: 0, child: null, timer: null, intencional: false, pendente: null, resolverSaida: null };
      filhos.set(key, entrada);
    }
    entrada.spec = spec;
    entrada.serial = serialDe(spec);
    entrada.intencional = false;
    entrada.pendente = null;
    if (entrada.timer) {
      clearTimeout(entrada.timer);
      entrada.timer = null;
    }
    const [bin, ...args] = spec.cmd;
    console.log(`[supervisor] ${key}: subindo (${spec.cmd.join(' ')})`);
    const envFilho = { ...process.env, ...spec.env };
    // PAIR_NUMBER é do processo inteiro: herdado, parearia o MESMO número em
    // toda linha — e conectar o mesmo número duas vezes derruba a sessão.
    // Só a linha padrão mantém o pareamento headless por env; as demais
    // nascem para QR/pareamento pela UI da linha (fatia 8).
if (!spec.padrao && key.startsWith('linha:')) delete envFilho.PAIR_NUMBER;
    // WAC_CONTROL_PORT do ambiente (4310 no compose) tem precedência sobre
    // CONTROL_PORT na resolução do coletor — sem espelhar, toda linha herdaria
    // a porta da principal e colidiria (EADDRINUSE em loop no smoke).
    if (spec.env.WAC_CONTROL_PORT || spec.env.CONTROL_PORT) {
      envFilho.WAC_CONTROL_PORT = spec.env.WAC_CONTROL_PORT || spec.env.CONTROL_PORT;
    }
    const child = spawn(bin, args, {
      cwd: RAIZ_REPO,
      env: envFilho,
      stdio: 'inherit',
      detached: true,
    });
    entrada.child = child;
    entrada.iniciadoEm = Date.now();
    entrada.resolverSaida = null;
    let erroTratado = false;

    const aoSair = (motivo) => {
      if (entrada.child !== child) return;
      entrada.child = null;
      if (entrada.resolverSaida) {
        const r = entrada.resolverSaida;
        entrada.resolverSaida = null;
        r();
      }
      console.log(`[supervisor] ${key}: saiu (${motivo})`);
      if (encerrando) return;
      if (entrada.pendente) {
        const novo = entrada.pendente;
        entrada.pendente = null;
        entrada.tentativas = 0;
        iniciarFilho(key, novo);
        return;
      }
      if (entrada.intencional) {
        filhos.delete(key);
        return;
      }
      if (!desejadosAtuais.has(key)) {
        filhos.delete(key);
        return;
      }
      if (Date.now() - entrada.iniciadoEm > ESTAVEL) entrada.tentativas = 0;
      const atraso = Math.min(BACKOFF_MAX, BACKOFF_BASE * 2 ** entrada.tentativas);
      entrada.tentativas += 1;
      console.log(`[supervisor] ${key}: reiniciando em ${atraso}ms (tentativa ${entrada.tentativas})`);
      entrada.timer = setTimeout(() => {
        entrada.timer = null;
        if (!encerrando && desejadosAtuais.has(key)) iniciarFilho(key, entrada.spec);
      }, atraso);
    };

    child.on('error', (err) => {
      if (erroTratado) return;
      erroTratado = true;
      console.error(`[supervisor] ${key}: erro ao subir: ${err.message}`);
      aoSair(`erro: ${err.message}`);
    });
    child.on('exit', (code, signal) => {
      erroTratado = true;
      aoSair(signal ? `sinal ${signal}` : `código ${code}`);
    });
  }

  function pararFilho(key, novoSpec = null) {
    const entrada = filhos.get(key);
    if (!entrada) return;
    entrada.pendente = novoSpec;
    entrada.intencional = true;
    if (entrada.timer) {
      clearTimeout(entrada.timer);
      entrada.timer = null;
      if (novoSpec && !encerrando) {
        entrada.tentativas = 0;
        iniciarFilho(key, novoSpec);
      } else if (!entrada.child) {
        filhos.delete(key);
      }
      return;
    }
    if (entrada.child) {
      matarGrupo(entrada.child, 'SIGTERM');
      const alvo = entrada.child;
      setTimeout(() => { if (filhos.get(key)?.child === alvo) matarGrupo(alvo, 'SIGKILL'); }, SHUTDOWN_TIMEOUT).unref?.();
    } else if (novoSpec && !encerrando) {
      // sem filho nem timer (janela entre saída e reinício): troca já
      entrada.tentativas = 0;
      iniciarFilho(key, novoSpec);
    } else if (!novoSpec) {
      filhos.delete(key);
    }
  }

  let desejadosAtuais = new Map();
  let ultimoConteudoRegistro = null;

  async function reconciliarUmaVez(primeira) {
    const plano = planoAtual();
    if (plano.conteudo !== ultimoConteudoRegistro) {
      ultimoConteudoRegistro = plano.conteudo;
      for (const erro of plano.erros) console.error(`[supervisor] registro: ${erro}`);
      console.log(`[supervisor] plano (${plano.origem}): coletores ${plano.coletores.map((c) => c.id).join(', ') || '(nenhum)'}`);
    }
    const desejados = new Map();
    if (painelCmd.length > 0) desejados.set('painel', { cmd: painelCmd, env: {} });
    for (const c of plano.coletores) {
      desejados.set(`linha:${c.id}`, { cmd: coletorCmd, env: c.env, padrao: c.padrao === true });
    }
    desejadosAtuais = desejados;

    for (const key of [...filhos.keys()]) {
      if (!desejados.has(key)) pararFilho(key);
    }
    let primeiroColetor = true;
    for (const [key, spec] of desejados) {
      if (encerrando) return;
      const entrada = filhos.get(key);
      if (entrada && entrada.serial !== serialDe(spec)) {
        if (entrada.pendente) entrada.pendente = spec;
        else pararFilho(key, spec);
        continue;
      }
      if (!entrada) {
        if (key.startsWith('linha:')) {
          if (!primeiroColetor && (primeira || STAGGER > 0)) await sleep(STAGGER);
          primeiroColetor = false;
        }
        iniciarFilho(key, spec);
      }
    }
  }

  let reconciliando = false;
  let reconciliarDeNovo = false;
  async function reconciliar(primeira = false) {
    if (reconciliando) {
      reconciliarDeNovo = true;
      return;
    }
    reconciliando = true;
    try {
      do {
        reconciliarDeNovo = false;
        await reconciliarUmaVez(primeira);
      } while (reconciliarDeNovo && !encerrando);
    } catch (e) {
      console.error(`[supervisor] erro ao reconciliar: ${e.message}`);
    } finally {
      reconciliando = false;
    }
  }

  // Observar o registro: fs.watch (debounce) + poll de segurança.
  let watcher = null;
  let timerDebounce = null;
  try {
    watcher = watch(dataDirPainel, (_evento, nome) => {
      if (nome && nome !== '.linhas.json') return;
      if (timerDebounce) clearTimeout(timerDebounce);
      timerDebounce = setTimeout(() => void reconciliar(), DEBOUNCE);
    });
    watcher.on('error', () => { watcher = null; });
  } catch {
    watcher = null; // o poll cobre
  }
  let timerPoll = null;
  if (POLL > 0) timerPoll = setInterval(() => void reconciliar(), POLL);

  async function encerrar(sinal) {
    if (encerrando) {
      for (const entrada of filhos.values()) if (entrada.child) matarGrupo(entrada.child, 'SIGKILL');
      return;
    }
    encerrando = true;
    console.log(`[supervisor] recebendo ${sinal} — encerrando filhos`);
    if (timerPoll) clearInterval(timerPoll);
    if (timerDebounce) clearTimeout(timerDebounce);
    watcher?.close();
    const saidas = [];
    for (const [key, entrada] of filhos) {
      entrada.intencional = true;
      entrada.pendente = null;
      if (entrada.timer) {
        clearTimeout(entrada.timer);
        entrada.timer = null;
      }
      if (entrada.child) {
        saidas.push(new Promise((r) => { entrada.resolverSaida = r; }));
        matarGrupo(entrada.child, 'SIGTERM');
        void key;
      }
    }
    const limite = sleep(SHUTDOWN_TIMEOUT);
    await Promise.race([Promise.all(saidas), limite]);
    for (const entrada of filhos.values()) {
      if (entrada.child) matarGrupo(entrada.child, 'SIGKILL');
    }
    if (saidas.length > 0) await Promise.race([Promise.all(saidas), sleep(1000)]);
    liberarLock();
    console.log('[supervisor] encerrado');
    process.exit(0);
  }
  process.on('SIGTERM', () => void encerrar('SIGTERM'));
  process.on('SIGINT', () => void encerrar('SIGINT'));

  console.log(`[supervisor] iniciado (lock ${lockArquivo})`);
  void reconciliar(true);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main();
}
