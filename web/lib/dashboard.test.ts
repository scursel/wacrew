import { describe, expect, it } from 'vitest';
import { explicarSinal, montarDashboard } from './dashboard';
import type { EntradaMetrica } from './metricas';

const agora = Date.parse('2026-09-04T12:00:00.000Z');
const D = 86_400_000;
const iso = (diasAtras: number) => new Date(agora - diasAtras * D).toISOString();

function chat(slug: string, msgsCliente: number, msgsMinhas = 0): EntradaMetrica {
  const m: EntradaMetrica['mensagens'] = [];
  for (let i = 0; i < msgsCliente; i++) m.push({ timestamp: iso(1 + (i % 20)), fromMe: false });
  for (let i = 0; i < msgsMinhas; i++) m.push({ timestamp: iso(2), fromMe: true });
  return { slug, nome: slug.toUpperCase(), mensagens: m };
}

describe('montarDashboard — contagem em 30 dias', () => {
  it('conta mensagens do cliente e total, fora da janela fica de fora', () => {
    const msgs: EntradaMetrica['mensagens'] = [
      { timestamp: iso(1), fromMe: false },
      { timestamp: iso(2), fromMe: true },
      { timestamp: iso(40), fromMe: false },
      { timestamp: iso(0), fromMe: false },
    ];
    const d = montarDashboard([{ slug: 'a', nome: 'A', mensagens: msgs }], agora);
    expect(d.linhas[0]).toEqual({ slug: 'a', nome: 'A', msgs30d: 3, msgsCliente30d: 2 });
    expect(d.totais).toEqual({ clientes: 1 });
  });

  it('multi-linha: porLinha soma clientes e mensagens de cliente por linha', () => {
    const d = montarDashboard(
      [
        { ...chat('a', 3), linha: 'principal', linhaRotulo: 'Principal' },
        { ...chat('oficina--b', 5), linha: 'oficina', linhaRotulo: 'Oficina' },
        { ...chat('oficina--c', 2), linha: 'oficina', linhaRotulo: 'Oficina' },
      ],
      agora,
    );
    expect(d.porLinha).toEqual([
      { linha: 'oficina', rotulo: 'Oficina', clientes: 2, msgsCliente30d: 7 },
      { linha: 'principal', rotulo: 'Principal', clientes: 1, msgsCliente30d: 3 },
    ]);
    expect(d.linhas.find((l) => l.slug === 'oficina--b')).toMatchObject({ linha: 'oficina', linhaRotulo: 'Oficina' });
  });

  it('ordena por mais mensagens do cliente, desempate por slug', () => {
    const d = montarDashboard([chat('y', 6), chat('x', 9), chat('z', 20), chat('a', 6)], agora);
    expect(d.linhas.map((l) => l.slug)).toEqual(['z', 'x', 'a', 'y']);
  });

  it('só o cliente conta como demanda: equipe não sobe a conta', () => {
    const msgs: EntradaMetrica['mensagens'] = [];
    for (let i = 0; i < 3; i++) msgs.push({ timestamp: iso(1), fromMe: false, papel: 'client' });
    for (let i = 0; i < 9; i++) msgs.push({ timestamp: iso(1), fromMe: false, papel: 'team' });
    const d = montarDashboard([{ slug: 'g', nome: 'G', mensagens: msgs }], agora);
    const l = d.linhas[0]!;
    expect(l.msgs30d).toBe(12);
    expect(l.msgsCliente30d).toBe(3);
  });

  it('sem papel informado, mensagem que não é minha segue contando como do cliente', () => {
    const d = montarDashboard([chat('a', 4)], agora);
    expect(d.linhas[0]!.msgsCliente30d).toBe(4);
  });

  it('explicarSinal (compat do MCP) aponta o aviso de espera como única explicação', () => {
    expect(explicarSinal('espera').length).toBeGreaterThan(10);
  });
});
