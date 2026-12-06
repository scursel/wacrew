import { describe, expect, it } from 'vitest';
import {
  avaliar,
  CONFIG_PADRAO,
  type Contexto,
  deveBloquear,
  type EnvioRegistrado,
  falas,
  type MensagemVista,
  mesclarConfig,
  parseLibera,
} from './anti-flood-core';

const GRUPO = '120363000000000000@g.us';
const DM = '5511999999999@s.whatsapp.net';
const MIN = 60_000;
const T0 = Date.parse('2026-12-01T15:00:00Z');

const envio = (
  jid: string,
  minAtras: number,
  extra: Partial<EnvioRegistrado> = {},
): EnvioRegistrado => ({
  jid,
  em: T0 - minAtras * MIN,
  regime: 'automacao',
  citou: false,
  ...extra,
});

/** Chat com `n` mensagens recebidas espalhadas nos últimos `min` minutos. */
const chatCom = (n: number, min: number, minhas = 0): MensagemVista[] =>
  Array.from({ length: n }, (_, i) => ({
    id: `m${i}`,
    em: T0 - min * MIN + (i * min * MIN) / n,
    fromMe: i < minhas,
  }));

const ctx = (c: Partial<Contexto> = {}): Contexto => ({ envios: [], chat: [], ...c });

describe('avaliar', () => {
  it('deixa passar o primeiro envio', () => {
    expect(avaliar(CONFIG_PADRAO, { jid: GRUPO, regime: 'automacao', agora: T0 }, ctx())).toEqual({
      ok: true,
    });
  });

  it('desligado no config, tudo passa', () => {
    const cfg = mesclarConfig({ ativo: false });
    const envios = Array.from({ length: 50 }, (_, i) => envio(GRUPO, i * 0.01));
    expect(avaliar(cfg, { jid: GRUPO, regime: 'automacao', agora: T0 }, ctx({ envios })).ok).toBe(
      true,
    );
  });

  it('recusa abaixo do intervalo mínimo e diz quando tentar', () => {
    const d = avaliar(
      CONFIG_PADRAO,
      { jid: GRUPO, regime: 'automacao', agora: T0 },
      ctx({ envios: [{ ...envio(GRUPO, 0), em: T0 - 8000 }], chat: chatCom(80, 60) }),
    );
    expect(d.ok).toBe(false);
    if (!d.ok) {
      expect(d.regra).toBe('intervalo');
      expect(d.liberaEm).toBe(T0 + 12_000);
      expect(d.mensagem).toMatch(/em 12 s/);
    }
  });

  it('recusa o 5º envio em 10 min no grupo', () => {
    const envios = [1, 3, 5, 7].map((m) => envio(GRUPO, m));
    const d = avaliar(
      CONFIG_PADRAO,
      { jid: GRUPO, regime: 'automacao', agora: T0 },
      ctx({ envios, chat: chatCom(200, 60) }),
    );
    expect(d.ok).toBe(false);
    if (!d.ok) {
      expect(d.regra).toBe('ritmo_10min');
      expect(d.liberaEm).toBe(T0 + 3 * MIN);
    }
  });

  it('DM aguenta mais que grupo', () => {
    const envios = [1, 3, 5, 7].map((m) => envio(DM, m));
    expect(
      avaliar(CONFIG_PADRAO, { jid: DM, regime: 'automacao', agora: T0 }, ctx({ envios })).ok,
    ).toBe(true);
  });

  it('painel tem o dobro do ritmo e não passa pelas regras de conversa', () => {
    const envios = [1, 3, 5, 7].map((m) => envio(GRUPO, m, { regime: 'painel' }));
    const d = avaliar(
      CONFIG_PADRAO,
      { jid: GRUPO, regime: 'painel', agora: T0, citar: 'velha' },
      ctx({ envios, chat: chatCom(10, 300, 9) }),
    );
    expect(d.ok).toBe(true);
  });

  it('teto da conta soma todos os chats', () => {
    const envios = Array.from({ length: 40 }, (_, i) => envio(`55119${i}@s.whatsapp.net`, i));
    const d = avaliar(CONFIG_PADRAO, { jid: DM, regime: 'automacao', agora: T0 }, ctx({ envios }));
    expect(!d.ok && d.regra).toBe('ritmo_conta');
  });

  it('recusa citar mensagem velha num grupo', () => {
    const chat = chatCom(300, 180);
    const d = avaliar(
      CONFIG_PADRAO,
      { jid: GRUPO, regime: 'automacao', agora: T0, citar: 'm10' },
      ctx({ chat }),
    );
    expect(d.ok).toBe(false);
    if (!d.ok) {
      expect(d.regra).toBe('citacao_antiga');
      expect(d.mensagem).toMatch(/mensagem geral/);
    }
  });

  it('citar algo que nem está na memória, com memória longa, é velho', () => {
    const d = avaliar(
      CONFIG_PADRAO,
      { jid: GRUPO, regime: 'automacao', agora: T0, citar: 'sumiu' },
      ctx({ chat: chatCom(100, 120) }),
    );
    expect(!d.ok && d.regra).toBe('citacao_antiga');
  });

  it('aceita citar mensagem recente', () => {
    const chat = chatCom(60, 60);
    const d = avaliar(
      CONFIG_PADRAO,
      { jid: GRUPO, regime: 'automacao', agora: T0, citar: 'm58' },
      ctx({ chat }),
    );
    expect(d.ok).toBe(true);
  });

  it('limita respostas individuais (citando) por hora', () => {
    const envios = [12, 20, 28, 36, 44, 52].map((m) => envio(GRUPO, m, { citou: true }));
    const d = avaliar(
      CONFIG_PADRAO,
      { jid: GRUPO, regime: 'automacao', agora: T0, citar: 'm298' },
      ctx({ envios, chat: chatCom(300, 60) }),
    );
    expect(!d.ok && d.regra).toBe('citacoes');
  });

  it('aceita resposta à última recebida recente mesmo após cota de citação e proporção', () => {
    const chat: MensagemVista[] = [
      { id: 'a', em: T0 - 20 * MIN, fromMe: true },
      { id: 'b', em: T0 - 19 * MIN, fromMe: false, de: 'p1' },
      { id: 'c', em: T0 - 18 * MIN, fromMe: true },
      { id: 'd', em: T0 - 17 * MIN, fromMe: false, de: 'p2' },
      { id: 'e', em: T0 - 16 * MIN, fromMe: true },
      { id: 'nova', em: T0 - MIN, fromMe: false, de: 'p3' },
    ];
    const envios = [12, 20, 28, 36, 44, 52].map((m) => envio(GRUPO, m, { citou: true }));
    const pedido = { jid: GRUPO, regime: 'automacao', agora: T0, citar: 'nova' } as const;
    expect(avaliar(CONFIG_PADRAO, pedido, ctx({ envios, chat })).ok).toBe(true);

    const depoisDaResposta = [...envios, envio(GRUPO, 0.5)];
    const repetida = avaliar(CONFIG_PADRAO, pedido, ctx({ envios: depoisDaResposta, chat }));
    expect(!repetida.ok && repetida.regra).toBe('citacoes');

    const semVaga = [...envios, ...[2, 4, 6, 8].map((m) => envio(GRUPO, m))];
    const limite = avaliar(CONFIG_PADRAO, pedido, ctx({ envios: semVaga, chat }));
    expect(!limite.ok && limite.regra).toBe('ritmo_10min');
  });

  it('aceita algumas respostas citando numa conversa ativa', () => {
    const envios = [15, 30, 45].map((m) => envio(GRUPO, m, { citou: true }));
    const d = avaliar(
      CONFIG_PADRAO,
      { jid: GRUPO, regime: 'automacao', agora: T0, citar: 'm298' },
      ctx({ envios, chat: chatCom(300, 60) }),
    );
    expect(d.ok).toBe(true);
  });

  it('recusa quando a conta domina o grupo', () => {
    // 25 respostas da conta intercaladas com 35 falas de clientes na última hora.
    const chat: MensagemVista[] = Array.from({ length: 60 }, (_, i) => ({
      id: `m${i}`,
      em: T0 - 59 * MIN + i * MIN,
      fromMe: i % 12 < 5,
      de: `p${i}`,
    }));
    const d = avaliar(CONFIG_PADRAO, { jid: GRUPO, regime: 'automacao', agora: T0 }, ctx({ chat }));
    expect(d.ok).toBe(false);
    if (!d.ok) {
      expect(d.regra).toBe('proporcao');
      expect(d.atual).toBe(5);
    }
  });

  it('grupo de atendimento com um cliente não cai na proporção', () => {
    // Pergunta e resposta alternadas com uma pessoa só, 5 vezes na hora.
    const chat: MensagemVista[] = Array.from({ length: 10 }, (_, i) => ({
      id: `m${i}`,
      em: T0 - 55 * MIN + i * 5 * MIN,
      fromMe: i % 2 === 1,
      ...(i % 2 === 0 ? { de: 'pedro' } : {}),
    }));
    const d = avaliar(CONFIG_PADRAO, { jid: GRUPO, regime: 'automacao', agora: T0 }, ctx({ chat }));
    expect(d.ok).toBe(true);
  });

  it('resposta em vários balões conta como uma fala só', () => {
    // 6 mensagens de clientes diferentes e uma resposta da conta quebrada em 6 balões.
    const chat: MensagemVista[] = [
      ...Array.from({ length: 6 }, (_, i) => ({
        id: `c${i}`,
        em: T0 - (50 - i * 5) * MIN,
        fromMe: false,
        de: `p${i}`,
      })),
      ...Array.from({ length: 6 }, (_, i) => ({
        id: `b${i}`,
        em: T0 - 15 * MIN + i * 10_000,
        fromMe: true,
      })),
    ];
    const d = avaliar(CONFIG_PADRAO, { jid: GRUPO, regime: 'automacao', agora: T0 }, ctx({ chat }));
    expect(d.ok).toBe(true);
  });

  it('balões da mesma pessoa só juntam com menos de 2 min entre eles', () => {
    const r = falas([
      { id: 'a', em: 0, fromMe: true },
      { id: 'b', em: 60_000, fromMe: true },
      { id: 'c', em: 60_000 + 3 * MIN, fromMe: true },
      { id: 'd', em: 60_000 + 3 * MIN + 1000, fromMe: false, de: 'x' },
      { id: 'e', em: 60_000 + 3 * MIN + 2000, fromMe: false, de: 'y' },
    ]);
    expect(r.map((m) => m.id)).toEqual(['b', 'c', 'd', 'e']);
  });

  it('grupo parado: o piso deixa responder', () => {
    const d = avaliar(
      CONFIG_PADRAO,
      { jid: GRUPO, regime: 'automacao', agora: T0 },
      ctx({ chat: chatCom(4, 60, 2) }),
    );
    expect(d.ok).toBe(true);
  });

  it('chat bloqueado recusa automação mas não o painel', () => {
    const c = ctx({ bloqueadoDesde: T0 - MIN });
    const auto = avaliar(CONFIG_PADRAO, { jid: DM, regime: 'automacao', agora: T0 }, c);
    expect(!auto.ok && auto.regra).toBe('bloqueado');
    expect(avaliar(CONFIG_PADRAO, { jid: DM, regime: 'painel', agora: T0 }, c).ok).toBe(true);
  });

  it('reproduz o flood: 25 respostas citando em 12 min param cedo', () => {
    const chat = chatCom(700, 360);
    const envios: EnvioRegistrado[] = [];
    let aceitos = 0;
    for (let i = 0; i < 25; i++) {
      const agora = T0 + i * 30_000;
      const d = avaliar(
        CONFIG_PADRAO,
        { jid: GRUPO, regime: 'automacao', agora, citar: `m${600 + i}` },
        ctx({ envios, chat }),
      );
      if (d.ok) {
        aceitos++;
        envios.push({ jid: GRUPO, em: agora, regime: 'automacao', citou: true });
      }
    }
    expect(aceitos).toBeLessThanOrEqual(3);
  });
});

describe('mesclarConfig', () => {
  it('aceita override parcial e ignora lixo', () => {
    const cfg = mesclarConfig({ grupo: { por10min: 2, porHora: 'x' }, contaPorHora: -1 });
    expect(cfg.grupo.por10min).toBe(2);
    expect(cfg.grupo.porHora).toBe(CONFIG_PADRAO.grupo.porHora);
    expect(cfg.contaPorHora).toBe(CONFIG_PADRAO.contaPorHora);
  });
});

describe('deveBloquear', () => {
  it('3 recusas em 60 min bloqueiam', () => {
    expect(deveBloquear(CONFIG_PADRAO, [T0 - 50 * MIN, T0 - 10 * MIN, T0], T0)).toBe(true);
    expect(deveBloquear(CONFIG_PADRAO, [T0 - 70 * MIN, T0 - 10 * MIN, T0], T0)).toBe(false);
  });
});

describe('parseLibera', () => {
  it('entende o comando do self-chat', () => {
    expect(parseLibera('libera founders-grupo')).toEqual({ alvo: 'founders-grupo' });
    expect(parseLibera('Libera todos ')).toEqual({ alvo: 'todos' });
    expect(parseLibera('liberado')).toBeNull();
  });
});
