import { TILE_SIZE, WALK_SPEED_PX_PER_SEC } from '@/app/(painel)/escritorio/constants';
import { findPath, isWalkable } from '@/app/(painel)/escritorio/office/layout/tileMap';
import { CharacterState, type TileType } from '@/app/(painel)/escritorio/office/types';
import {
  AUTOCENTER_ZONA_BBOX,
  tileNaOficina,
  type ZonaAutocenterBbox,
} from './escritorio-layout-tema-core';

export const EXIT_TIMEOUT_MS = 15_000;

export function timeoutSaidaMs(pathLen: number): number {
  const walkMsPerTile = (TILE_SIZE / WALK_SPEED_PX_PER_SEC) * 1000;
  return Math.max(EXIT_TIMEOUT_MS, pathLen * walkMsPerTile + 2000);
}
export const ATTENDANT_VENDAS_ID = -9001;
export const ATTENDANT_FINANCEIRO_ID = -9002;

export type ZonaAssento = 'recepcao' | 'vendas' | 'financeiro' | 'outros';

export interface ClienteOcupacaoAutocenter {
  slug: string;
  canonico?: string | null;
  zonaAutocenter?: string | null;
  statusConversa?: string | null;
  resolvedCut?: string | null;
  responsavel?: string | null;
  responsavelNome?: string | null;
  nome?: string | null;
  // Última mensagem da conversa (qualquer lado), em ms desde a época
  // (Date.parse de `ultima`), ou null quando não há registro. Decide se o
  // cliente está em atendimento (atividade nos últimos 10 minutos).
  ultimaAtividadeMs?: number | null;
}

export interface SaidaRegistro {
  canonico: string;
  resolvedCut: string;
  since: number;
  fase: 'andando' | 'concluida';
  timeoutMs?: number;
}

export interface MemoriaOcupacao {
  /** Primeira passada trata resolvida como “já estava resolvida no load”. */
  carregada: boolean;
  saidas: Map<string, SaidaRegistro>;
}

export function criarMemoriaOcupacao(): MemoriaOcupacao {
  return { carregada: false, saidas: new Map() };
}

export function chaveSaida(canonico: string, resolvedCut: string): string {
  return `${canonico}\0${resolvedCut}`;
}

export function canonicoDeCliente(c: ClienteOcupacaoAutocenter): string {
  const canon = c.canonico?.trim();
  return canon ? canon : c.slug;
}

export function corteDeCliente(c: ClienteOcupacaoAutocenter): string | null {
  if (c.statusConversa !== 'resolvida') return null;
  const cut = c.resolvedCut?.trim();
  return cut ? cut : 'status';
}

export function escolherAtendente(logins: Array<string | null | undefined>): string | null {
  const limpos = [
    ...new Set(logins.map((s) => s?.trim()).filter((s): s is string => Boolean(s))),
  ];
  limpos.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return limpos[0] ?? null;
}

const PREFIXO: Record<ZonaAssento, string> = {
  recepcao: 'seat-rec-',
  vendas: 'seat-vnd-',
  financeiro: 'seat-fin-',
  outros: 'seat-out-',
};

export function assentosDaZona(uids: string[], zona: ZonaAssento): string[] {
  const prefixo = PREFIXO[zona];
  return uids
    .filter((uid) => uid.startsWith(prefixo) || uid.split(':')[0]?.startsWith(prefixo))
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/** Janela que define "em atendimento": atividade na conversa nos últimos 10 minutos. */
export const JANELA_ATENDIMENTO_MS = 10 * 60 * 1000;

/**
 * Um cliente está em atendimento quando há atividade recente na conversa:
 * a última mensagem (qualquer lado) dentro dos últimos 10 minutos.
 * Sem timestamp, não está em atendimento.
 */
export function emAtendimento(c: ClienteOcupacaoAutocenter, agora: number): boolean {
  const t = c.ultimaAtividadeMs;
  return typeof t === 'number' && Number.isFinite(t) && agora - t <= JANELA_ATENDIMENTO_MS;
}

/** Prefixo dos assentos do balcão de atendimento de cada zona (sem recepção/outros). */
const PREFIXO_BALCAO: Record<'vendas' | 'financeiro', string> = {
  vendas: 'seat-vnd-balc-',
  financeiro: 'seat-fin-balc-',
};

/** Assentos do balcão de atendimento da zona (ordenados como assentosDaZona). */
export function assentosBalcao(uids: string[], zona: 'vendas' | 'financeiro'): string[] {
  const prefixo = PREFIXO_BALCAO[zona];
  return uids
    .filter((uid) => uid.startsWith(prefixo) || uid.split(':')[0]?.startsWith(prefixo))
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

function zonaAssento(zona: string | null | undefined): ZonaAssento {
  if (zona === 'vendas' || zona === 'financeiro' || zona === 'outros' || zona === 'recepcao') return zona;
  return 'recepcao';
}

export interface AcaoAssento {
  canonico: string;
  seatUid: string | null;
  tileEspera: { col: number; row: number } | null;
  zona: ZonaAssento;
}

export interface PlanoOcupacao {
  spawn: AcaoAssento[];
  manter: AcaoAssento[];
  iniciarSaida: Array<{ canonico: string; resolvedCut: string; since: number }>;
  cancelarSaida: string[];
  remover: Array<{ canonico: string; motivo: 'porta' | 'timeout' | 'load' }>;
  ignorarResolvida: string[];
  hostessPostUid: string | null;
  atendentes: Array<{
    zona: 'vendas' | 'financeiro';
    login: string | null;
    nome: string | null;
    postUid: string;
  }>;
  saindo: string[];
  ativos: string[];
}

export interface EntradaPlano {
  now: number;
  timeoutMs?: number;
  memoria: MemoriaOcupacao;
  clientes: ClienteOcupacaoAutocenter[];
  seatUids: string[];
  postVendas: string | null;
  postFinanceiro: string | null;
  postRec: string | null;
  temPorta: boolean;
  noMapa: Set<string>;
  assentoAtual: Map<string, string | null>;
  naPorta: Set<string>;
  tilesEspera: Record<ZonaAssento, Array<{ col: number; row: number }>>;
  tileEsperaAtual: Map<string, { col: number; row: number }>;
}

export function tilesAlcancaveis(
  startCol: number,
  startRow: number,
  tileMap: TileType[][],
  blocked: Set<string>,
): Set<string> {
  const visited = new Set<string>();
  const startKey = `${startCol},${startRow}`;
  visited.add(startKey);
  const queue: Array<{ col: number; row: number }> = [{ col: startCol, row: startRow }];
  let head = 0;
  const dirs = [
    [0, -1],
    [0, 1],
    [-1, 0],
    [1, 0],
  ];
  while (head < queue.length) {
    const cur = queue[head++]!;
    for (const [dc, dr] of dirs) {
      const nc = cur.col + dc;
      const nr = cur.row + dr;
      const key = `${nc},${nr}`;
      if (visited.has(key)) continue;
      if (!isWalkable(nc, nr, tileMap, blocked)) continue;
      visited.add(key);
      queue.push({ col: nc, row: nr });
    }
  }
  return visited;
}

export function tilesEsperaZona(
  zona: ZonaAssento,
  tileMap: TileType[][],
  blocked: Set<string>,
  seatTiles: Set<string>,
  alcancaveis?: Set<string>,
): Array<{ col: number; row: number }> {
  const bbox = AUTOCENTER_ZONA_BBOX[zona as ZonaAutocenterBbox];
  const { c0, r0, w, h } = bbox;
  const raw: Array<{ col: number; row: number }> = [];
  for (let r = r0; r < r0 + h; r++) {
    for (let c = c0; c < c0 + w; c++) {
      if (tileNaOficina(c, r)) continue;
      const key = `${c},${r}`;
      if (seatTiles.has(key)) continue;
      if (alcancaveis && !alcancaveis.has(key)) continue;
      if (!isWalkable(c, r, tileMap, blocked)) continue;
      raw.push({ col: c, row: r });
    }
  }
  if (raw.length <= 1) return raw;
  raw.sort((a, b) => (a.row === b.row ? a.col - b.col : a.row - b.row));

  // Ordenação por ponto mais distante: espalha a fila pela sala em vez de empilhar na primeira linha.
  const targetCol = c0 + (w - 1) / 2;
  const targetRow = r0 + Math.min(h - 1, Math.max(1, h * 0.6));
  let firstIdx = 0;
  let firstScore = Infinity;
  for (let i = 0; i < raw.length; i++) {
    const t = raw[i]!;
    const d = (t.col - targetCol) ** 2 + (t.row - targetRow) ** 2 + (t.row === r0 ? 9 : 0);
    if (d < firstScore) {
      firstScore = d;
      firstIdx = i;
    }
  }

  const chosen: Array<{ col: number; row: number }> = [raw[firstIdx]!];
  const used = new Uint8Array(raw.length);
  used[firstIdx] = 1;

  while (chosen.length < raw.length) {
    let bestIdx = -1;
    let bestScore = -1;
    for (let i = 0; i < raw.length; i++) {
      if (used[i]) continue;
      const cand = raw[i]!;
      let minDistSq = Infinity;
      for (const prev of chosen) {
        const dc = cand.col - prev.col;
        const dr = cand.row - prev.row;
        // Peso horizontal ligeiramente maior dá mais respiro pros rótulos de nome.
        const distSq = dc * dc + dr * dr * 1.4;
        if (distSq < minDistSq) minDistSq = distSq;
      }
      // Desempate sutil afastando da parede norte enquanto houver área livre no meio.
      const score = minDistSq - (cand.row === r0 ? 0.25 : 0);
      if (score > bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }
    if (bestIdx < 0) break;
    used[bestIdx] = 1;
    chosen.push(raw[bestIdx]!);
  }
  return chosen;
}

function dedupe(clientes: ClienteOcupacaoAutocenter[]): ClienteOcupacaoAutocenter[] {
  const vistos = new Set<string>();
  const out: ClienteOcupacaoAutocenter[] = [];
  for (const c of clientes) {
    const key = canonicoDeCliente(c);
    if (vistos.has(key)) continue;
    vistos.add(key);
    out.push(c);
  }
  return out;
}

export function planejarOcupacaoAutocenter(entrada: EntradaPlano): PlanoOcupacao {
  const timeout = entrada.timeoutMs ?? EXIT_TIMEOUT_MS;
  const memoria = entrada.memoria;
  const clientes = dedupe(entrada.clientes);
  const rec = assentosDaZona(entrada.seatUids, 'recepcao');
  const hostessPostUid = entrada.postRec;
  const pools: Record<ZonaAssento, string[]> = {
    recepcao: [...rec],
    vendas: assentosDaZona(entrada.seatUids, 'vendas'),
    financeiro: assentosDaZona(entrada.seatUids, 'financeiro'),
    outros: assentosDaZona(entrada.seatUids, 'outros'),
  };
  // Assentos do balcão de atendimento de cada sala (subset dos pools da zona).
  const balcao: Record<'vendas' | 'financeiro', string[]> = {
    vendas: assentosBalcao(entrada.seatUids, 'vendas'),
    financeiro: assentosBalcao(entrada.seatUids, 'financeiro'),
  };

  const plano: PlanoOcupacao = {
    spawn: [],
    manter: [],
    iniciarSaida: [],
    cancelarSaida: [],
    remover: [],
    ignorarResolvida: [],
    hostessPostUid,
    atendentes: [],
    saindo: [],
    ativos: [],
  };

  const querAssento: Array<{ canonico: string; zona: ZonaAssento; ativo: boolean; atual: string | null }> = [];

  for (const c of clientes) {
    const canonico = canonicoDeCliente(c);
    const cut = corteDeCliente(c);
    const onMap = entrada.noMapa.has(canonico);

    if (!cut) {
      let cancelou = false;
      for (const [key, saida] of [...memoria.saidas.entries()]) {
        if (saida.canonico !== canonico) continue;
        if (saida.fase === 'andando') cancelou = true;
        memoria.saidas.delete(key);
      }
      if (cancelou) plano.cancelarSaida.push(canonico);
      querAssento.push({
        canonico,
        zona: zonaAssento(c.zonaAutocenter),
        ativo: emAtendimento(c, entrada.now),
        atual: entrada.assentoAtual.get(canonico) ?? null,
      });
      continue;
    }

    const key = chaveSaida(canonico, cut);
    for (const [outra, saida] of [...memoria.saidas.entries()]) {
      if (saida.canonico === canonico && outra !== key && saida.fase === 'andando') {
        memoria.saidas.delete(outra);
      }
    }
    const recSaida = memoria.saidas.get(key);

    if (!memoria.carregada) {
      memoria.saidas.set(key, { canonico, resolvedCut: cut, since: entrada.now, fase: 'concluida' });
      plano.ignorarResolvida.push(canonico);
      if (onMap) plano.remover.push({ canonico, motivo: 'load' });
      continue;
    }

    if (recSaida?.fase === 'concluida') {
      if (onMap) plano.remover.push({ canonico, motivo: 'timeout' });
      continue;
    }

    if (recSaida?.fase === 'andando') {
      const chegou = entrada.temPorta && entrada.naPorta.has(canonico);
      const limite = recSaida.timeoutMs ?? timeout;
      const estourou = entrada.now - recSaida.since >= limite;
      if (chegou) {
        recSaida.fase = 'concluida';
        plano.remover.push({ canonico, motivo: 'porta' });
      } else if (estourou) {
        recSaida.fase = 'concluida';
        plano.remover.push({ canonico, motivo: 'timeout' });
      } else {
        plano.saindo.push(canonico);
        plano.ativos.push(canonico);
      }
      continue;
    }

    if (!onMap) {
      memoria.saidas.set(key, { canonico, resolvedCut: cut, since: entrada.now, fase: 'concluida' });
      plano.ignorarResolvida.push(canonico);
      continue;
    }

    memoria.saidas.set(key, { canonico, resolvedCut: cut, since: entrada.now, fase: 'andando' });
    plano.iniciarSaida.push({ canonico, resolvedCut: cut, since: entrada.now });
    plano.saindo.push(canonico);
    plano.ativos.push(canonico);
  }

  // Onde cada cliente senta:
  // - cliente em atendimento de vendas/financeiro → balcão da sua zona;
  // - cliente sem atividade (qualquer zona, inclusive vendas/financeiro)
  //   ou em atendimento sem assento livre no balcão → espera da recepção;
  // - recepção e outros mantêm o comportamento atual.
  const poolAssentos = (q: (typeof querAssento)[number]): string[] => {
    if (q.ativo && (q.zona === 'vendas' || q.zona === 'financeiro'))
      return [...balcao[q.zona], ...pools.recepcao];
    if (q.zona === 'vendas' || q.zona === 'financeiro') return pools.recepcao;
    return pools[q.zona];
  };
  const zonaEspera = (q: (typeof querAssento)[number]): ZonaAssento => {
    if (q.zona === 'vendas' || q.zona === 'financeiro') return 'recepcao';
    return q.zona;
  };
  const zonaDoAssento = (uid: string): ZonaAssento => {
    if (uid.startsWith('seat-rec-')) return 'recepcao';
    if (uid.startsWith('seat-vnd-')) return 'vendas';
    if (uid.startsWith('seat-fin-')) return 'financeiro';
    return 'outros';
  };

  const taken = new Set<string>();
  const ordenados = [...querAssento].sort((a, b) =>
    a.canonico < b.canonico ? -1 : a.canonico > b.canonico ? 1 : 0,
  );
  const assigned = new Map<string, string | null>();
  for (const q of ordenados) {
    const atual = q.atual;
    if (atual && poolAssentos(q).includes(atual) && !taken.has(atual)) {
      taken.add(atual);
      assigned.set(q.canonico, atual);
    }
  }
  for (const q of ordenados) {
    if (assigned.has(q.canonico)) continue;
    const livre = poolAssentos(q).find((uid) => !taken.has(uid)) ?? null;
    if (livre) taken.add(livre);
    assigned.set(q.canonico, livre);
  }
  const overflowIdx: Record<ZonaAssento, number> = {
    recepcao: 0,
    vendas: 0,
    financeiro: 0,
    outros: 0,
  };
  const usedWaitTiles: Record<ZonaAssento, Set<string>> = {
    recepcao: new Set(),
    vendas: new Set(),
    financeiro: new Set(),
    outros: new Set(),
  };
  const waitTileAssigned = new Map<string, { col: number; row: number } | null>();
  // 1ª passada: mantém o tile de espera de quem já estava na sala sem duplicar posição.
  for (const q of ordenados) {
    if (assigned.get(q.canonico)) continue;
    const zona = zonaEspera(q);
    const pool = entrada.tilesEspera[zona] ?? [];
    const atual = entrada.tileEsperaAtual.get(q.canonico);
    if (atual && pool.some((t) => t.col === atual.col && t.row === atual.row)) {
      const k = `${atual.col},${atual.row}`;
      if (!usedWaitTiles[zona].has(k)) {
        usedWaitTiles[zona].add(k);
        waitTileAssigned.set(q.canonico, atual);
      }
    }
  }
  // 2ª passada: aloca tiles espaçados livres para os demais clientes em espera.
  for (const q of ordenados) {
    const seatUid = assigned.get(q.canonico) ?? null;
    let tileEspera: { col: number; row: number } | null = null;
    if (!seatUid) {
      if (waitTileAssigned.has(q.canonico)) {
        tileEspera = waitTileAssigned.get(q.canonico) ?? null;
      } else {
        const zona = zonaEspera(q);
        const pool = entrada.tilesEspera[zona] ?? [];
        const free = pool.find((t) => !usedWaitTiles[zona].has(`${t.col},${t.row}`));
        if (free) {
          usedWaitTiles[zona].add(`${free.col},${free.row}`);
          tileEspera = free;
        } else if (pool.length > 0) {
          const idx = overflowIdx[zona]++;
          tileEspera = pool[idx % pool.length] ?? null;
        }
      }
    }
    const acao: AcaoAssento = {
      canonico: q.canonico,
      seatUid,
      tileEspera,
      // A zona efetiva é onde o cliente fica (ex.: inativo de vendas com
      // assento na recepção → 'recepcao').
      zona: seatUid ? zonaDoAssento(seatUid) : zonaEspera(q),
    };
    if (entrada.noMapa.has(q.canonico)) plano.manter.push(acao);
    else plano.spawn.push(acao);
    plano.ativos.push(q.canonico);
  }

  const logins = new Map<ZonaAssento, string[]>();
  for (const c of clientes) {
    if (corteDeCliente(c)) continue;
    const zona = zonaAssento(c.zonaAutocenter);
    const lista = logins.get(zona) ?? [];
    if (c.responsavel?.trim()) lista.push(c.responsavel.trim());
    logins.set(zona, lista);
  }
  const nomeDeLogin = (zona: ZonaAssento, login: string | null): string | null => {
    if (!login) return null;
    for (const c of clientes) {
      if (corteDeCliente(c)) continue;
      if (zonaAssento(c.zonaAutocenter) !== zona) continue;
      if (c.responsavel?.trim() === login) return c.responsavelNome?.trim() || login;
    }
    return login;
  };
  if (entrada.postVendas) {
    const login = escolherAtendente(logins.get('vendas') ?? []);
    plano.atendentes.push({
      zona: 'vendas',
      login,
      nome: nomeDeLogin('vendas', login),
      postUid: entrada.postVendas,
    });
  }
  if (entrada.postFinanceiro) {
    const login = escolherAtendente(logins.get('financeiro') ?? []);
    plano.atendentes.push({
      zona: 'financeiro',
      login,
      nome: nomeDeLogin('financeiro', login),
      postUid: entrada.postFinanceiro,
    });
  }

  memoria.carregada = true;
  return plano;
}

export interface PersonagemOcupacao {
  id: number;
  seatId: string | null;
  tileCol: number;
  tileRow: number;
  x: number;
  y: number;
  dir: number;
  path: Array<{ col: number; row: number }>;
  moveProgress: number;
  state: string;
  isActive: boolean;
  isLeader: boolean;
  isPlayerControlled: boolean;
  pathLock: 'exit' | null;
  matrixEffect: 'spawn' | 'despawn' | null;
  matrixEffectTimer: number;
  folderName?: string;
  palette: number;
}

export interface EscritorioOcupavel<C extends PersonagemOcupacao = PersonagemOcupacao> {
  seats: Map<string, { uid: string; assigned: boolean; seatCol: number; seatRow: number; facingDir: number }>;
  characters: Map<number, C>;
  tileMap: TileType[][];
  blockedTiles: Set<string>;
  getLayout(): { furniture: Array<{ uid: string; col: number; row: number }> };
  addAgent(
    id: number,
    preferredPalette?: number,
    preferredHueShift?: number,
    preferredSeatId?: string,
    skipSpawnEffect?: boolean,
    folderName?: string,
    spawnTile?: { col: number; row: number },
    allowFreeSeat?: boolean,
  ): void;
  removeAgent(id: number): void;
}

export interface SyncOcupacaoOpts {
  now: number;
  leaderId: number;
  idFor: (canonico: string) => number;
  paletteFor: (canonico: string) => number;
  timeoutMs?: number;
}

function centro(col: number, row: number): { x: number; y: number } {
  return { x: col * TILE_SIZE + TILE_SIZE / 2, y: row * TILE_SIZE + TILE_SIZE / 2 };
}

function snap(ch: PersonagemOcupacao, col: number, row: number, dir?: number): void {
  const c = centro(col, row);
  ch.tileCol = col;
  ch.tileRow = row;
  ch.x = c.x;
  ch.y = c.y;
  ch.path = [];
  ch.moveProgress = 0;
  if (dir !== undefined) ch.dir = dir;
}

function tilePerto(
  col: number,
  row: number,
  tileMap: TileType[][],
  blocked: Set<string>,
): { col: number; row: number } {
  const cands = [
    { col, row: row + 1 },
    { col, row: row - 1 },
    { col: col - 1, row },
    { col: col + 1, row },
    { col, row },
  ];
  for (const t of cands) {
    if (isWalkable(t.col, t.row, tileMap, blocked)) return t;
  }
  return { col, row: row + 1 };
}

export function syncAutocenterOccupancy<C extends PersonagemOcupacao>(
  os: EscritorioOcupavel<C>,
  clientes: ClienteOcupacaoAutocenter[],
  memoria: MemoriaOcupacao,
  opts: SyncOcupacaoOpts,
): { saindo: string[] } {
  const furniture = os.getLayout().furniture ?? [];
  const door = furniture.find((f) => f.uid === 'door-exit') ?? null;
  const postVendas = furniture.find((f) => f.uid === 'post-vnd')?.uid ?? null;
  const postFinanceiro = furniture.find((f) => f.uid === 'post-fin')?.uid ?? null;
  const postRec = furniture.find((f) => f.uid === 'post-rec')?.uid ?? null;

  const idPorCanon = new Map<string, number>();
  for (const c of clientes) idPorCanon.set(canonicoDeCliente(c), opts.idFor(canonicoDeCliente(c)));

  const noMapa = new Set<string>();
  const assentoAtual = new Map<string, string | null>();
  const tileEsperaAtual = new Map<string, { col: number; row: number }>();
  const naPorta = new Set<string>();
  for (const [id, ch] of os.characters) {
    if (ch.matrixEffect === 'despawn') continue;
    const canon = [...idPorCanon.entries()].find(([, cid]) => cid === id)?.[0];
    if (!canon) continue;
    noMapa.add(canon);
    assentoAtual.set(canon, ch.seatId);
    if (!ch.seatId) tileEsperaAtual.set(canon, { col: ch.tileCol, row: ch.tileRow });
    if (
      door &&
      ch.pathLock === 'exit' &&
      ch.path.length === 0 &&
      ch.tileCol === door.col &&
      ch.tileRow === door.row
    ) {
      naPorta.add(canon);
    }
  }

  const seatTiles = new Set<string>();
  for (const seat of os.seats.values()) {
    seatTiles.add(`${seat.seatCol},${seat.seatRow}`);
  }
  const alcancaveis = door
    ? tilesAlcancaveis(door.col, door.row, os.tileMap, os.blockedTiles)
    : undefined;
  const tilesEspera: Record<ZonaAssento, Array<{ col: number; row: number }>> = {
    recepcao: tilesEsperaZona('recepcao', os.tileMap, os.blockedTiles, seatTiles, alcancaveis),
    vendas: tilesEsperaZona('vendas', os.tileMap, os.blockedTiles, seatTiles, alcancaveis),
    financeiro: tilesEsperaZona('financeiro', os.tileMap, os.blockedTiles, seatTiles, alcancaveis),
    outros: tilesEsperaZona('outros', os.tileMap, os.blockedTiles, seatTiles, alcancaveis),
  };

  const plano = planejarOcupacaoAutocenter({
    now: opts.now,
    timeoutMs: opts.timeoutMs,
    memoria,
    clientes,
    seatUids: [...os.seats.keys()],
    postVendas,
    postFinanceiro,
    postRec,
    temPorta: Boolean(door),
    noMapa,
    assentoAtual,
    naPorta,
    tilesEspera,
    tileEsperaAtual,
  });

  for (const seat of os.seats.values()) seat.assigned = false;

  const posts = new Map(furniture.map((f) => [f.uid, f]));

  const leader = os.characters.get(opts.leaderId);
  if (plano.hostessPostUid && leader && !leader.isPlayerControlled) {
    const post = posts.get(plano.hostessPostUid);
    if (post) {
      leader.seatId = null;
      leader.isActive = true;
      leader.pathLock = null;
      const destino = tilePerto(post.col, post.row, os.tileMap, os.blockedTiles);
      if (leader.path.length === 0 && leader.tileCol === destino.col && leader.tileRow === destino.row) {
        leader.state = CharacterState.TYPE;
      } else if (leader.path.length === 0) {
        snap(leader, destino.col, destino.row);
        leader.state = CharacterState.TYPE;
      }
    }
  }

  for (const canon of plano.cancelarSaida) {
    const ch = os.characters.get(opts.idFor(canon));
    if (!ch) continue;
    if (ch.matrixEffect === 'despawn') {
      ch.matrixEffect = null;
      ch.matrixEffectTimer = 0;
    }
    ch.pathLock = null;
  }

  const colocar = (acao: AcaoAssento) => {
    const id = opts.idFor(acao.canonico);
    const nome = clientes.find((c) => canonicoDeCliente(c) === acao.canonico)?.nome ?? acao.canonico;
    if (!os.characters.has(id)) {
      os.addAgent(
        id,
        opts.paletteFor(acao.canonico),
        0,
        acao.seatUid ?? undefined,
        true,
        nome ?? undefined,
        acao.tileEspera ?? undefined,
        Boolean(acao.seatUid),
      );
    }
    const ch = os.characters.get(id);
    if (!ch) return;
    if (ch.matrixEffect === 'despawn') {
      ch.matrixEffect = null;
      ch.matrixEffectTimer = 0;
    }
    ch.pathLock = null;
    ch.isActive = true;
    if (!acao.seatUid) {
      if (ch.seatId) {
        const antigo = os.seats.get(ch.seatId);
        if (antigo) antigo.assigned = false;
      }
      ch.seatId = null;
      if (acao.tileEspera) {
        const dest = acao.tileEspera;
        if (ch.tileCol === dest.col && ch.tileRow === dest.row && ch.path.length === 0) {
          ch.state = CharacterState.IDLE;
          return;
        }
        const fim = ch.path.at(-1);
        if (fim && fim.col === dest.col && fim.row === dest.row && ch.path.length > 0) return;
        const path = findPath(ch.tileCol, ch.tileRow, dest.col, dest.row, os.tileMap, os.blockedTiles);
        if (path.length > 0) {
          ch.path = path;
          ch.moveProgress = 0;
          ch.state = CharacterState.WALK;
        } else {
          snap(ch, dest.col, dest.row);
          ch.state = CharacterState.IDLE;
        }
      }
      return;
    }
    const seat = os.seats.get(acao.seatUid);
    if (!seat) {
      ch.seatId = null;
      return;
    }
    seat.assigned = true;
    const mesmo = ch.seatId === acao.seatUid;
    ch.seatId = acao.seatUid;
    if (mesmo && ch.path.length > 0) return;
    if (ch.tileCol === seat.seatCol && ch.tileRow === seat.seatRow && ch.path.length === 0) {
      ch.state = CharacterState.TYPE;
      ch.dir = seat.facingDir;
      return;
    }
    const seatKey = `${seat.seatCol},${seat.seatRow}`;
    const wasBlocked = os.blockedTiles.has(seatKey);
    if (wasBlocked) os.blockedTiles.delete(seatKey);
    let path: Array<{ col: number; row: number }>;
    try {
      path = findPath(
        ch.tileCol,
        ch.tileRow,
        seat.seatCol,
        seat.seatRow,
        os.tileMap,
        os.blockedTiles,
      );
    } finally {
      if (wasBlocked) os.blockedTiles.add(seatKey);
    }
    if (path.length > 0) {
      ch.path = path;
      ch.moveProgress = 0;
      ch.state = CharacterState.WALK;
    } else {
      snap(ch, seat.seatCol, seat.seatRow, seat.facingDir);
      ch.state = CharacterState.TYPE;
    }
  };

  const comAssento = [...plano.spawn, ...plano.manter].sort((a, b) => Number(!a.seatUid) - Number(!b.seatUid));
  for (const acao of comAssento) colocar(acao);

  const iniciados = new Set(plano.iniciarSaida.map((e) => e.canonico));
  for (const ex of plano.iniciarSaida) {
    const ch = os.characters.get(opts.idFor(ex.canonico));
    if (!ch || ch.matrixEffect === 'despawn') continue;
    if (ch.seatId) {
      const seat = os.seats.get(ch.seatId);
      if (seat) seat.assigned = false;
    }
    ch.seatId = null;
    ch.isActive = false;
    ch.pathLock = 'exit';
    if (door) {
      const path = findPath(ch.tileCol, ch.tileRow, door.col, door.row, os.tileMap, os.blockedTiles);
      ch.path = path;
      ch.moveProgress = 0;
      ch.state = path.length > 0 ? CharacterState.WALK : CharacterState.IDLE;
      const key = chaveSaida(ex.canonico, ex.resolvedCut);
      const reg = memoria.saidas.get(key);
      if (reg) reg.timeoutMs = timeoutSaidaMs(path.length);
    } else {
      ch.path = [];
      ch.moveProgress = 0;
      ch.state = CharacterState.IDLE;
    }
  }

  for (const canon of plano.saindo) {
    if (iniciados.has(canon)) continue;
    const ch = os.characters.get(opts.idFor(canon));
    if (!ch || ch.matrixEffect === 'despawn') continue;
    if (ch.seatId) {
      const seat = os.seats.get(ch.seatId);
      if (seat) seat.assigned = false;
      ch.seatId = null;
    }
    ch.pathLock = 'exit';
    ch.isActive = false;
  }

  for (const rem of plano.remover) {
    const id = opts.idFor(rem.canonico);
    if (os.characters.has(id)) os.removeAgent(id);
  }

  const idsAtendentes = new Set<number>();
  for (const at of plano.atendentes) {
    const id = at.zona === 'vendas' ? ATTENDANT_VENDAS_ID : ATTENDANT_FINANCEIRO_ID;
    idsAtendentes.add(id);
    const post = posts.get(at.postUid);
    if (!post) continue;
    const rotulo = at.nome ?? at.login ?? 'Atendimento';
    if (!os.characters.has(id)) {
      os.addAgent(id, at.zona === 'vendas' ? 1 : 2, 0, undefined, true, rotulo);
    }
    const ch = os.characters.get(id);
    if (!ch || ch.matrixEffect === 'despawn') continue;
    if (ch.seatId) {
      const seat = os.seats.get(ch.seatId);
      if (seat) seat.assigned = false;
      ch.seatId = null;
    }
    ch.folderName = rotulo;
    ch.isActive = true;
    ch.pathLock = null;
    const destino = tilePerto(post.col, post.row, os.tileMap, os.blockedTiles);
    if (ch.path.length === 0 && (ch.tileCol !== destino.col || ch.tileRow !== destino.row)) {
      snap(ch, destino.col, destino.row);
      ch.state = CharacterState.TYPE;
    }
  }

  const keep = new Set<number>([opts.leaderId, ...idsAtendentes]);
  for (const canon of plano.ativos) keep.add(opts.idFor(canon));
  for (const [id, ch] of [...os.characters.entries()]) {
    if (ch.isPlayerControlled || ch.isLeader) continue;
    if (keep.has(id)) continue;
    if (ch.matrixEffect === 'despawn') continue;
    os.removeAgent(id);
  }

  return { saindo: plano.saindo };
}
