import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';

// Carrega o service worker de verdade (public/sw.js) com um `self` falso e dispara o clique na notificação.
function clicar(url: string | undefined, clientes: unknown[], openWindow = vi.fn(async () => null)) {
  const src = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8');
  const ouvintes = new Map<string, (ev: unknown) => void>();
  const self = {
    location: { origin: 'https://painel.exemplo' },
    addEventListener: (tipo: string, fn: (ev: unknown) => void) => ouvintes.set(tipo, fn),
    skipWaiting: vi.fn(),
    clients: { claim: vi.fn(), matchAll: vi.fn(async () => clientes), openWindow },
    registration: {},
  };
  new Function('self', src)(self);
  let pendente: Promise<unknown> = Promise.resolve();
  ouvintes.get('notificationclick')?.({
    notification: { close: vi.fn(), data: url === undefined ? undefined : { url } },
    waitUntil: (p: Promise<unknown>) => {
      pendente = p;
    },
  });
  return pendente.then(() => ({ openWindow }));
}

describe('sw.js: clique na notificação', () => {
  it('aba já na rota do alvo (com a mesma busca) só ganha foco', async () => {
    const focus = vi.fn(async () => null);
    const navigate = vi.fn(async () => null);
    await clicar('/inbox?msg=1', [{ url: 'https://painel.exemplo/inbox?msg=1', focus, navigate }]);
    expect(focus).toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
  });

  it('aba em outra rota navega para o alvo e foca', async () => {
    const focus = vi.fn(async () => null);
    const navigate = vi.fn(async () => ({ focus }));
    await clicar('/inbox?msg=1', [{ url: 'https://painel.exemplo/clientes', focus: vi.fn(), navigate }]);
    expect(navigate).toHaveBeenCalledWith('/inbox?msg=1');
    expect(focus).toHaveBeenCalled();
  });

  it('se a navegação falha, abre uma janela nova no alvo (em vez de sumir)', async () => {
    const navigate = vi.fn(async () => {
      throw new Error('cliente fechado');
    });
    const { openWindow } = await clicar('/inbox', [{ url: 'https://painel.exemplo/clientes', focus: vi.fn(), navigate }]);
    expect(openWindow).toHaveBeenCalledWith('/inbox');
  });

  it('sem nenhuma aba abre o alvo; sem alvo cai em /inbox', async () => {
    const semAba = await clicar('/clientes', []);
    expect(semAba.openWindow).toHaveBeenCalledWith('/clientes');
    const semAlvo = await clicar(undefined, []);
    expect(semAlvo.openWindow).toHaveBeenCalledWith('/inbox');
  });
});
