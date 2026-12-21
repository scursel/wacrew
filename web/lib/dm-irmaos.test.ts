import { describe, expect, it } from 'vitest';
import type { Contacts } from './contacts';
import type { MessageView } from './data';
import { autonomoDosIrmaos, fundirMensagens, mesclarCaudaMensagens, slugsIrmaosDeDm } from './dm-irmaos';

const c: Contacts = {
  names: new Map(),
  ownIds: new Set(),
  teamIds: new Set(),
  // o LID 400000… é o mesmo contato do telefone 5511987650001
  phones: new Map([
    ['40000000000001', '5511987650001'],
    ['5511987650001', '5511987650001'],
  ]),
  lids: new Set(['40000000000001', '99999999999999']),
  hasSidecar: true,
};
const existentes = new Set(['dm-5511987650001', 'dm-40000000000001', 'dm-111', 'grupo-x']);

describe('slugsIrmaosDeDm', () => {
  it('slug de LID traz o slug do telefone junto (telefone primeiro)', () => {
    expect(slugsIrmaosDeDm('dm-40000000000001', c, existentes)).toEqual([
      'dm-5511987650001',
      'dm-40000000000001',
    ]);
  });

  it('slug de telefone traz o slug de LID junto', () => {
    expect(slugsIrmaosDeDm('dm-5511987650001', c, existentes)).toEqual([
      'dm-5511987650001',
      'dm-40000000000001',
    ]);
  });

  it('irmão que não existe no coletor não entra', () => {
    const so = new Set(['dm-40000000000001']);
    expect(slugsIrmaosDeDm('dm-40000000000001', c, so)).toEqual(['dm-40000000000001']);
  });

  it('LID sem telefone conhecido fica sozinho', () => {
    expect(slugsIrmaosDeDm('dm-99999999999999', c, existentes)).toEqual(['dm-99999999999999']);
  });

  it('grupo não é DM: devolve o próprio slug', () => {
    expect(slugsIrmaosDeDm('grupo-x', c, existentes)).toEqual(['grupo-x']);
  });

  it('chave composta (linha--dm-...) mantém o prefixo e só casa irmãos da mesma linha', () => {
    const daLinha = new Set(['oficina--dm-5511987650001', 'oficina--dm-40000000000001', 'dm-5511987650001']);
    expect(slugsIrmaosDeDm('oficina--dm-40000000000001', c, daLinha)).toEqual([
      'oficina--dm-5511987650001',
      'oficina--dm-40000000000001',
    ]);
    expect(slugsIrmaosDeDm('oficina--dm-5511987650001', c, daLinha)).toEqual([
      'oficina--dm-5511987650001',
      'oficina--dm-40000000000001',
    ]);
  });

  it('chave composta de grupo não vira DM', () => {
    expect(slugsIrmaosDeDm('oficina--grupo-x', c, existentes)).toEqual(['oficina--grupo-x']);
  });
});

describe('fundirMensagens', () => {
  const m = (id: string, ts: string) => ({ id, timestamp: ts }) as MessageView;

  it('junta as listas por id (sem duplicar) e ordena por tempo', () => {
    const out = fundirMensagens([
      [m('b', '2026-09-09T10:00:00Z'), m('c', '2026-09-10T10:00:00Z')],
      [m('a', '2026-09-08T10:00:00Z'), m('b', '2026-09-09T10:00:00Z')],
    ]);
    expect(out.map((x) => x.id)).toEqual(['a', 'b', 'c']);
  });
});

describe('mesclarCaudaMensagens', () => {
  const m = (id: string, ts: string) => ({ id, timestamp: ts }) as MessageView;

  it('tail vazio preserva cur intacto (não zera a conversa)', () => {
    const cur = [m('a', '2026-09-08T10:00:00Z'), m('b', '2026-09-09T10:00:00Z')];
    const out = mesclarCaudaMensagens(cur, []);
    expect(out).toBe(cur);
    expect(out.map((x) => x.id)).toEqual(['a', 'b']);
  });

  it('preserva o histórico acima da cauda e troca a cauda por id', () => {
    const cur = [
      m('old', '2026-09-01T10:00:00Z'),
      m('mid', '2026-09-08T10:00:00Z'),
      m('tail-old', '2026-09-09T10:00:00Z'),
    ];
    const tail = [m('mid', '2026-09-08T10:00:00Z'), m('tail-new', '2026-09-10T10:00:00Z')];
    expect(mesclarCaudaMensagens(cur, tail).map((x) => x.id)).toEqual(['old', 'mid', 'tail-new']);
  });
});

describe('autonomoDosIrmaos', () => {
  it('vale se o modo autônomo estiver ligado em qualquer irmão da DM partida', () => {
    expect(autonomoDosIrmaos({ 'dm-lid': true }, ['dm-tel', 'dm-lid'])).toBe(true);
    expect(autonomoDosIrmaos({ 'dm-tel': true }, ['dm-tel', 'dm-lid'])).toBe(true);
  });

  it('é falso quando nenhum irmão está no autônomo', () => {
    expect(autonomoDosIrmaos({ 'dm-tel': false }, ['dm-tel', 'dm-lid'])).toBe(false);
    expect(autonomoDosIrmaos({}, ['dm-tel'])).toBe(false);
  });
});

describe('fundirMensagens: ordem por instante', () => {
  it('ordena pelo instante real, mesmo com fusos diferentes (localeCompare errava)', () => {
    // 09:00 em -02:00 é 11:00Z: vem depois de 10:00Z, apesar de "09" < "10" no texto.
    const a = { id: 'a', timestamp: '2026-11-25T10:00:00.000Z' } as MessageView;
    const b = { id: 'b', timestamp: '2026-11-25T09:00:00-02:00' } as MessageView;
    expect(fundirMensagens([[b], [a]]).map((m) => m.id)).toEqual(['a', 'b']);
  });
});
