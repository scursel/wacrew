import { describe, expect, it } from 'vitest';
import {
  metricasValidas,
  payloadFichaContato,
  payloadVeiculosContato,
  relatorioEquipeValido,
  removerSinal,
  restaurarSinal,
} from './robustez-painel';

describe('item 31 — só campos editados', () => {
  it('veículos não enviam nome/telefone derivados do slug', () => {
    const body = payloadVeiculosContato('dm-551199', [{ id: 'v1', modelo: 'Civic' }]);
    expect(body).toEqual({ id: 'dm-551199', veiculos: [{ id: 'v1', modelo: 'Civic' }] });
    expect('nome' in body).toBe(false);
    expect('telefone' in body).toBe(false);
  });

  it('ficha envia só email/empresa/notas', () => {
    const body = payloadFichaContato('dm-551199', { email: 'a@b.com', empresa: '', notas: 'ok' });
    expect(body).toEqual({ id: 'dm-551199', email: 'a@b.com', empresa: '', notas: 'ok' });
    expect('nome' in body).toBe(false);
    expect('telefone' in body).toBe(false);
  });
});

describe('JSON de erro/formato inválido', () => {
  it('metricasValidas rejeita erro sem ranking', () => {
    expect(metricasValidas({ error: 'falha' })).toBe(false);
    expect(metricasValidas(null)).toBe(false);
    expect(metricasValidas({ ranking: 'x' })).toBe(false);
    expect(metricasValidas({ ranking: [] })).toBe(true);
  });

  it('relatorioEquipeValido rejeita erro sem agentes/csat', () => {
    expect(relatorioEquipeValido({ error: 'falha' })).toBe(false);
    expect(relatorioEquipeValido({ agentes: [], csat: null })).toBe(false);
    expect(relatorioEquipeValido({ agentes: [], csat: { total: 0, media: null, distribuicao: {} } })).toBe(true);
  });
});

describe('item 33 — Ignorar sinal atômico', () => {
  it('removerSinal ignora chave já removida (duplo clique não remove duas vezes)', () => {
    const lista = [{ chave: 'a' }, { chave: 'b' }];
    const r1 = removerSinal(lista, 'a');
    expect(r1).toEqual({ lista: [{ chave: 'b' }], removido: true });
    const r2 = removerSinal(r1.lista, 'a');
    expect(r2).toEqual({ lista: [{ chave: 'b' }], removido: false });
  });

  it('restaurarSinal não sobrescreve itens resolvidos no meio nem duplica', () => {
    const atual = [{ chave: 'c' }];
    expect(restaurarSinal(atual, { chave: 'a' })).toEqual([{ chave: 'a' }, { chave: 'c' }]);
    expect(restaurarSinal([{ chave: 'a' }, { chave: 'c' }], { chave: 'a' })).toEqual([{ chave: 'a' }, { chave: 'c' }]);
  });
});
