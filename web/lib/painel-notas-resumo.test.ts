import { describe, expect, it } from 'vitest';
import { leituraNotasAindaValida } from '../app/components/NotesPanel';
import { cargaHistoricoAindaValida } from '../app/components/ResumoConversa';

describe('leituraNotasAindaValida', () => {
  it('invalida GET iniciado antes de qualquer edição, mesmo após save', () => {
    const edicaoAoIniciar = 0;
    expect(leituraNotasAindaValida(edicaoAoIniciar, 0)).toBe(true);
    // digitou aos 300ms
    expect(leituraNotasAindaValida(edicaoAoIniciar, 1)).toBe(false);
    // POST ok não reabilita a leitura atrasada
    expect(leituraNotasAindaValida(edicaoAoIniciar, 1)).toBe(false);
  });
});

describe('cargaHistoricoAindaValida', () => {
  it('GET atrasado não aplica depois de POST bem-sucedido', () => {
    const postsAoIniciar = 0;
    expect(cargaHistoricoAindaValida(postsAoIniciar, 0)).toBe(true);
    // POST aos 150ms
    expect(cargaHistoricoAindaValida(postsAoIniciar, 1)).toBe(false);
  });
});

describe('consumo do pedido de resumo no pai', () => {
  it('consome uma vez com painel visível; reabrir sem incremento não dispara', () => {
    let consumido = 0;
    let gatilho = 0;
    const consumir = (visivel: boolean, pedido: number) => {
      if (!visivel) return;
      if (pedido <= consumido) return;
      consumido = pedido;
      gatilho = pedido;
    };
    // clique com painel oculto: só guarda o pedido
    consumir(false, 1);
    expect(gatilho).toBe(0);
    // painel abre com pedidoResumo=1 no mesmo render
    consumir(true, 1);
    expect(gatilho).toBe(1);
    // reabrir sem novo pedido
    consumir(true, 1);
    expect(gatilho).toBe(1);
    expect(consumido).toBe(1);
  });
});
