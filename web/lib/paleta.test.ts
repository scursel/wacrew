import { describe, expect, it } from 'vitest';
import type { ResultadoBuscaMensagem } from './busca-mensagens';
import {
  atalhoDaPaleta,
  agruparPorSecao,
  chaveDaConversa,
  eventoAbrirPaleta,
  hintDoGrupo,
  hitsDaConsulta,
  podeBuscarNasMensagens,
  textoInicialDaPaleta,
  type HitsDaPaleta,
} from './paleta';

describe('paleta de busca', () => {
  it('leva o texto digitado no evento cmdk:open', () => {
    const e = eventoAbrirPaleta('  pastilha de freio ');
    expect(e.type).toBe('cmdk:open');
    expect(textoInicialDaPaleta(e)).toBe('pastilha de freio');
  });

  it('abre vazia com o evento simples ou com dado inesperado', () => {
    expect(textoInicialDaPaleta(new Event('cmdk:open'))).toBe('');
    expect(textoInicialDaPaleta(new CustomEvent('cmdk:open'))).toBe('');
    expect(textoInicialDaPaleta(new CustomEvent('cmdk:open', { detail: 42 }))).toBe('');
  });

  it('só oferece a busca nas mensagens onde a paleta existe e o texto basta', () => {
    expect(podeBuscarNasMensagens('dono', 'freio')).toBe(true);
    expect(podeBuscarNasMensagens('dono', ' f ')).toBe(false);
    expect(podeBuscarNasMensagens('dono', '')).toBe(false);
    expect(podeBuscarNasMensagens('atendimento', 'freio')).toBe(false);
  });

  it('mostra o atalho do sistema', () => {
    expect(atalhoDaPaleta('MacIntel')).toBe('⌘ K');
    expect(atalhoDaPaleta('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)')).toBe('⌘ K');
    expect(atalhoDaPaleta('Win32')).toBe('Ctrl K');
    expect(atalhoDaPaleta('Mozilla/5.0 (X11; Linux x86_64)')).toBe('Ctrl K');
    expect(atalhoDaPaleta('Mozilla/5.0 (Linux; Android 14)')).toBe('Ctrl K');
  });
});

describe('multi-linha na paleta', () => {
  it('ID e destino usam a chave completa; resumo sem chave cai no slug', () => {
    // Mesmo slug "teste" na principal e na oficina: só a chave completa distingüe.
    expect(chaveDaConversa({ slug: 'teste', chave: 'oficina--teste' })).toBe('oficina--teste');
    expect(chaveDaConversa({ slug: 'teste', chave: 'teste' })).toBe('teste');
    expect(chaveDaConversa({ slug: 'teste' })).toBe('teste');
  });

  it('o hint mostra a linha só quando há mais de uma', () => {
    expect(hintDoGrupo({ linha: 'oficina', messageCount: 12 }, true)).toBe('oficina · 12 msg');
    expect(hintDoGrupo({ linha: 'principal', messageCount: 12 }, true)).toBe('principal · 12 msg');
    expect(hintDoGrupo({ linha: 'oficina', messageCount: 12 }, false)).toBe('12 msg');
    expect(hintDoGrupo({ messageCount: 3 }, true)).toBe('3 msg');
  });
});

describe('corrida da busca de mensagens', () => {
  it('só usa hits da consulta que os gerou', () => {
    const hits: HitsDaPaleta = { q: 'freio', msgs: [{ id: 'm1' } as ResultadoBuscaMensagem], veiculos: [] };
    expect(hitsDaConsulta(hits, 'freio').msgs).toHaveLength(1);
    expect(hitsDaConsulta(hits, 'pastilha').msgs).toEqual([]);
    expect(hitsDaConsulta(hits, 'pastilha').veiculos).toEqual([]);
  });
});

describe('opções da paleta', () => {
  it('agrupa por seção mantendo o índice na lista plana', () => {
    const opcoes = [
      { id: 'hoje', section: 'Ir para' },
      { id: 'g-teste', section: 'Ir para grupo' },
      { id: 'config', section: 'Ir para' },
    ];
    expect(agruparPorSecao(opcoes)).toEqual([
      ['Ir para', [{ c: opcoes[0], idx: 0 }, { c: opcoes[2], idx: 2 }]],
      ['Ir para grupo', [{ c: opcoes[1], idx: 1 }]],
    ]);
    expect(agruparPorSecao([])).toEqual([]);
  });
});
