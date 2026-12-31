import { randomUUID } from 'node:crypto';
import { mkdir, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

export type ConnectionState = 'open' | 'connecting' | 'qr' | 'close' | 'logged_out' | 'unknown';

export interface CollectorStatus {
  connection: ConnectionState;
  /** String do QR para o painel renderizar; null quando não há pareamento pendente. */
  qr: string | null;
  /** Código de pareamento por número quando gerado; null caso contrário. */
  pairingCode: string | null;
  watchedCount: number;
  updatedAt: string;
  /** Quando a conexão atual ficou `open`. */
  connectedAt?: string | null;
  /** True quando `receivedPendingNotifications` concluiu nesta conexão. */
  pendingSyncDone?: boolean;
  /** Timestamp da última mensagem recebida (não-fromMe). */
  lastInboundAt?: string | null;
  /** Quantidade de quedas/stream:error nos últimos 60 minutos. */
  recentDisconnects?: number;
  /** Motivo resumido da última queda, limpo quando a sincronização conclui. */
  lastError?: string | null;
  /** Identidade da linha multi-linha (`WAC_LINHA_ID`); ausente na instalação de 1 linha. */
  linha?: string;
  /** Últimos 4 dígitos do número desta linha; ausente/`""` quando desconhecido. */
  ultimos4?: string;
}

const JANELA_QUEDAS_MS = 60 * 60_000;
const THROTTLE_INBOUND_MS = 10_000;

/**
 * Publica o estado do coletor em `<dataDir>/.collector-status.json`.
 * O painel lê esse arquivo para mostrar conexão, saúde de sincronização e QR no navegador.
 */
export class StatusStore {
  private readonly path: string;
  private connection: ConnectionState = 'unknown';
  private qr: string | null = null;
  private pairingCode: string | null = null;
  private watchedCount = 0;
  private connectedAt: string | null = null;
  private pendingSyncDone = false;
  private lastInboundAt: string | null = null;
  private lastInboundFlushMs = 0;
  private disconnectTimes: number[] = [];
  private lastError: string | null = null;
  private linha: string | null = null;
  private ultimos4: string | null = null;
  private flushQueue: Promise<void> = Promise.resolve();

  constructor(dataDir: string) {
    this.path = join(dataDir, '.collector-status.json');
  }

  async setConnection(
    connection: string | undefined,
    qr: string | null,
    pairingCode?: string | null,
    extra?: { pendingSyncDone?: boolean; disconnectReason?: string | null },
  ): Promise<void> {
    this.qr = qr;
    if (qr) this.connection = 'qr';
    else if (connection === 'open') this.connection = 'open';
    else if (connection === 'connecting') this.connection = 'connecting';
    else if (connection === 'close') this.connection = 'close';
    else if (connection === 'logged_out') this.connection = 'logged_out';

    if (connection === 'open') {
      // O Baileys pode confirmar as pendências antes de emitir open na mesma conexão.
      this.connectedAt = new Date().toISOString();
    } else if (
      connection === 'connecting' ||
      connection === 'close' ||
      connection === 'logged_out'
    ) {
      this.pendingSyncDone = false;
    }

    if (typeof extra?.pendingSyncDone === 'boolean') {
      this.pendingSyncDone = extra.pendingSyncDone;
      if (extra.pendingSyncDone) this.lastError = null;
    }

    if (extra?.disconnectReason) {
      this.registrarQuedaInterna(extra.disconnectReason);
    }

    if (connection === 'open' || connection === 'logged_out') {
      this.pairingCode = null;
    } else if (pairingCode !== undefined) {
      this.pairingCode = pairingCode;
    }
    await this.flush();
  }

  async setPendingSyncDone(done: boolean): Promise<void> {
    this.pendingSyncDone = done;
    if (done) this.lastError = null;
    await this.flush();
  }

  async recordDisconnect(reason?: string | null, nowMs = Date.now()): Promise<void> {
    this.registrarQuedaInterna(reason ?? 'desconectado', nowMs);
    await this.flush(nowMs);
  }

  async recordInbound(iso: string, nowMs = Date.now()): Promise<void> {
    if (!this.lastInboundAt || iso > this.lastInboundAt) {
      this.lastInboundAt = iso;
    }
    if (nowMs - this.lastInboundFlushMs < THROTTLE_INBOUND_MS) return;
    this.lastInboundFlushMs = nowMs;
    await this.flush(nowMs);
  }

  async setWatchedCount(count: number): Promise<void> {
    this.watchedCount = count;
    await this.flush();
  }

  /** Espera as gravações pendentes (usado no shutdown). */
  flushPendente(): Promise<void> {
    return this.flushQueue;
  }

  /** Identidade da linha (multi-linha): id do registro + últimos 4 do número próprio. */
  async setLinha(linha: string, ultimos4: string): Promise<void> {
    this.linha = linha;
    this.ultimos4 = ultimos4;
    await this.flush();
  }

  private registrarQuedaInterna(reason: string, nowMs = Date.now()): void {
    this.disconnectTimes.push(nowMs);
    this.podarQuedas(nowMs);
    this.lastError = reason.slice(0, 160);
  }

  private podarQuedas(nowMs = Date.now()): void {
    const limite = nowMs - JANELA_QUEDAS_MS;
    this.disconnectTimes = this.disconnectTimes.filter((t) => t >= limite);
  }

  private flush(nowMs = Date.now()): Promise<void> {
    this.podarQuedas(nowMs);
    const status: CollectorStatus = {
      connection: this.connection,
      qr: this.qr,
      pairingCode: this.pairingCode,
      watchedCount: this.watchedCount,
      updatedAt: new Date(nowMs).toISOString(),
      connectedAt: this.connectedAt,
      pendingSyncDone: this.pendingSyncDone,
      lastInboundAt: this.lastInboundAt,
      recentDisconnects: this.disconnectTimes.length,
      lastError: this.lastError,
      // Ausentes enquanto setLinha nunca rodou (antes da primeira conexão aberta).
      ...(this.linha !== null ? { linha: this.linha, ultimos4: this.ultimos4 ?? '' } : {}),
    };
    const next = this.flushQueue.then(async () => {
      const dir = dirname(this.path);
      await mkdir(dir, { recursive: true });
      const tmp = join(dir, `.collector-status.${process.pid}.${randomUUID()}.tmp`);
      await writeFile(tmp, JSON.stringify(status, null, 2), 'utf8');
      await rename(tmp, this.path);
    });
    this.flushQueue = next.catch(() => {});
    return next;
  }
}
