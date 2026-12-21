import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LAYOUT_SAVE_DEBOUNCE_MS } from '@/app/(painel)/escritorio/constants';
import {
  criarEditorSaveController,
  restaurarMapaPadrao,
} from '@/app/(painel)/escritorio/lib/editorSaveController';
import type { OfficeLayout } from '@/app/(painel)/escritorio/office/types';

const layout = (n: number) => ({ version: 1, cols: n, rows: 1, tiles: [], furniture: [] }) as unknown as OfficeLayout;

describe('editorSaveController', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('flush grava imediatamente a edição pendente (sair antes de 500ms não perde)', () => {
    const salvar = vi.fn();
    const timerRef = { current: null as ReturnType<typeof setTimeout> | null };
    const c = criarEditorSaveController<OfficeLayout>(salvar, LAYOUT_SAVE_DEBOUNCE_MS, timerRef);
    c.agendar(layout(1));
    expect(salvar).not.toHaveBeenCalled();
    vi.advanceTimersByTime(LAYOUT_SAVE_DEBOUNCE_MS - 100);
    c.flush();
    expect(salvar).toHaveBeenCalledTimes(1);
    expect(salvar).toHaveBeenCalledWith(layout(1));
    vi.advanceTimersByTime(LAYOUT_SAVE_DEBOUNCE_MS * 2);
    expect(salvar).toHaveBeenCalledTimes(1);
    expect(timerRef.current).toBeNull();
  });

  it('cancelar descarta o timer pendente sem gravar', () => {
    const salvar = vi.fn();
    const timerRef = { current: null as ReturnType<typeof setTimeout> | null };
    const c = criarEditorSaveController<OfficeLayout>(salvar, LAYOUT_SAVE_DEBOUNCE_MS, timerRef);
    c.agendar(layout(2));
    c.cancelar();
    vi.advanceTimersByTime(LAYOUT_SAVE_DEBOUNCE_MS * 2);
    expect(salvar).not.toHaveBeenCalled();
    expect(c.pendente()).toBe(false);
  });
});

describe('restaurarMapaPadrao', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => vi.useRealTimers());

  it('cancela o debounce do editor antes do reset e recarrega o layout padrão', async () => {
    const salvar = vi.fn();
    const timerRef = { current: null as ReturnType<typeof setTimeout> | null };
    const c = criarEditorSaveController<OfficeLayout>(salvar, LAYOUT_SAVE_DEBOUNCE_MS, timerRef);
    c.agendar(layout(9));

    const reloadLayout = vi.fn(async () => {});
    const fetchImpl = vi.fn(async () => true);
    // Simula o fetch real do reset devolvendo o layout padrão
    const fetchRealista = vi.fn(async (url: string, init?: RequestInit) => {
      expect(url).toContain('/api/escritorio/layout');
      expect(JSON.parse(String(init?.body))).toMatchObject({ reset: true });
      return new Response(JSON.stringify({ layout: layout(16), tema: 'autocenter' }), { status: 200 });
    });

    const ok = await restaurarMapaPadrao({
      tema: 'autocenter',
      descartarSessao: () => c.cancelar(),
      temaAtual: () => 'autocenter',
      reloadLayout,
      fetchImpl: fetchRealista as unknown as typeof fetch,
    });
    expect(ok).toBe(true);
    expect(reloadLayout).toHaveBeenCalledWith(layout(16));
    // O timer antigo não pode regravar por cima do mapa padrão.
    vi.advanceTimersByTime(LAYOUT_SAVE_DEBOUNCE_MS * 2);
    expect(salvar).not.toHaveBeenCalled();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('falha HTTP do reset devolve false e não recarrega', async () => {
    const reloadLayout = vi.fn(async () => {});
    const ok = await restaurarMapaPadrao({
      tema: 'autocenter',
      descartarSessao: () => {},
      temaAtual: () => 'autocenter',
      reloadLayout,
      fetchImpl: (async () => new Response('erro', { status: 500 })) as unknown as typeof fetch,
    });
    expect(ok).toBe(false);
    expect(reloadLayout).not.toHaveBeenCalled();
  });
});
