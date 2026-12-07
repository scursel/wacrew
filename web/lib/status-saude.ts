export interface StatusSaudeCampos {
  connection?: string;
  connectedAt?: string | null;
  pendingSyncDone?: boolean;
  lastInboundAt?: string | null;
  recentDisconnects?: number;
  lastError?: string | null;
}

/** Detecta conexão "open" porém degradada (sincronização pendente travada >90s ou quedas recorrentes). */
export function motivoDegradado(status: StatusSaudeCampos | null | undefined, nowMs = Date.now()): string | null {
  if (!status || status.connection !== 'open') return null;
  if (status.pendingSyncDone === false && status.connectedAt) {
    const abertoMs = nowMs - Date.parse(status.connectedAt);
    if (Number.isFinite(abertoMs) && abertoMs > 90_000) {
      return 'Sincronização travada';
    }
  }
  if ((status.recentDisconnects ?? 0) >= 3) {
    return 'Quedas recorrentes';
  }
  return null;
}
