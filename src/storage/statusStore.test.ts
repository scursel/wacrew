import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type CollectorStatus, StatusStore } from './statusStore.js';

describe('StatusStore', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'wac-status-'));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  async function ler(): Promise<CollectorStatus> {
    return JSON.parse(
      await readFile(join(dir, '.collector-status.json'), 'utf8'),
    ) as CollectorStatus;
  }

  it('registra pendingSyncDone, lastInboundAt e quedas na janela de 60 minutos', async () => {
    const store = new StatusStore(dir);
    const base = Date.UTC(2026, 11, 7, 12, 0, 0);

    await store.setConnection('open', null, null, { pendingSyncDone: false });
    let st = await ler();
    expect(st.connection).toBe('open');
    expect(st.pendingSyncDone).toBe(false);
    expect(st.connectedAt).toBeTruthy();

    await store.recordDisconnect('status 500: stream errored out', base);
    await store.recordDisconnect('status 500: stream errored out', base + 10_000);
    st = await ler();
    expect(st.recentDisconnects).toBe(2);
    expect(st.lastError).toContain('status 500');

    await store.setPendingSyncDone(true);
    st = await ler();
    expect(st.pendingSyncDone).toBe(true);
    expect(st.lastError).toBeNull();

    await store.recordInbound('2026-12-07T12:05:00.000Z', base + 61 * 60_000);
    st = await ler();
    expect(st.lastInboundAt).toBe('2026-12-07T12:05:00.000Z');
    expect(st.recentDisconnects).toBe(0);
  });
});
