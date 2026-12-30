import { describe, expect, it } from 'vitest';
import { ordenarCards, primeiraLinha, tipoDoSlug } from './clientes';

function card(over: Partial<Parameters<typeof ordenarCards>[0][number]> & { temMsgNova?: boolean } = {}) {
  return {
    slug: 'x',
    aguardando: false,
    waitingMs: 0,
    ultimaTimestamp: null as string | null,
    silenciado: false,
    ...over,
  };
}

describe('ordenarCards', () => {
  it('aguardando vem antes de em dia, mais antigo primeiro', () => {
    const cards = [
      card({ slug: 'em-dia', ultimaTimestamp: '2026-08-24T12:00:00Z' }),
      card({ slug: 'espera-curta', aguardando: true, waitingMs: 1000 }),
      card({ slug: 'espera-longa', aguardando: true, waitingMs: 999_999 }),
    ];
    expect(ordenarCards(cards).map((c) => c.slug)).toEqual([
      'espera-longa',
      'espera-curta',
      'em-dia',
    ]);
  });

  it('em dia ordena por atividade mais recente', () => {
    const cards = [
      card({ slug: 'antigo', ultimaTimestamp: '2026-08-20T10:00:00Z' }),
      card({ slug: 'recente', ultimaTimestamp: '2026-08-24T10:00:00Z' }),
      card({ slug: 'sem-msg', ultimaTimestamp: null }),
    ];
    expect(ordenarCards(cards).map((c) => c.slug)).toEqual(['recente', 'antigo', 'sem-msg']);
  });

  it('silenciados vão pro fim, mesmo aguardando', () => {
    const cards = [
      card({ slug: 'mudo-esperando', aguardando: true, waitingMs: 999_999, silenciado: true }),
      card({ slug: 'em-dia', ultimaTimestamp: '2026-08-24T12:00:00Z' }),
    ];
    expect(ordenarCards(cards).map((c) => c.slug)).toEqual(['em-dia', 'mudo-esperando']);
  });

  it('ordenarCards: mensagem nova não passa na frente de quem espera há mais tempo', () => {
    const agora = Date.parse('2026-08-24T12:00:00Z');
    const cards = [
      // Espera longa JÁ VISTA (sem temMsgNova)...
      card({ slug: 'visto-5d', aguardando: true, waitingMs: 5 * 86_400_000, ultimaEsperaEm: '2026-08-20T10:00:00Z' }),
      // ...contra esperas curtas explicitamente NOVAS: a novidade não fura a fila.
      card({ slug: 'nova-mais-antiga', aguardando: true, temMsgNova: true, waitingMs: 3 * 86_400_000, ultimaEsperaEm: '2026-08-24T11:00:00Z' }),
      card({ slug: 'nova-agora', aguardando: true, temMsgNova: true, waitingMs: 2 * 86_400_000, ultimaEsperaEm: '2026-08-24T12:00:00Z' }),
    ];
    expect(ordenarCards(cards, agora).map((c) => c.slug)).toEqual(['visto-5d', 'nova-mais-antiga', 'nova-agora']);
  });

  it('ordenarCards: parada há mais de 7 dias fica depois; se o cliente voltou a escrever, sobe', () => {
    const agora = Date.parse('2026-08-24T12:00:00Z');
    const d20 = { aguardando: true, waitingMs: 20 * 86_400_000 };
    const cards = [
      card({ slug: 'parada', ...d20, ultimaEsperaEm: '2026-08-04T12:00:00Z' }),
      card({ slug: 'uma-hora', aguardando: true, waitingMs: 3_600_000, ultimaEsperaEm: '2026-08-24T11:00:00Z' }),
      card({ slug: 'voltou', ...d20, ultimaEsperaEm: '2026-08-24T11:00:00Z' }),
    ];
    expect(ordenarCards(cards, agora).map((c) => c.slug)).toEqual(['voltou', 'uma-hora', 'parada']);
  });
});

describe('primeiraLinha', () => {
  it('devolve a primeira linha não vazia, aparada', () => {
    expect(primeiraLinha('\n  aguardando aprovação do cliente\nsegunda linha')).toBe(
      'aguardando aprovação do cliente',
    );
  });

  it('trunca linha longa com reticências', () => {
    const longa = 'a'.repeat(100);
    const out = primeiraLinha(longa);
    expect(out?.length).toBe(80);
    expect(out?.endsWith('…')).toBe(true);
  });

  it('nota vazia ou só espaço vira null', () => {
    expect(primeiraLinha('   \n  ')).toBeNull();
    expect(primeiraLinha(undefined)).toBeNull();
  });
});

describe('tipoDoSlug', () => {
  it('slug dm-* é dm, resto é grupo', () => {
    expect(tipoDoSlug('dm-5511999998888')).toBe('dm');
    expect(tipoDoSlug('acme-x-parceria')).toBe('grupo');
  });
});

// ── rotuloTempo: relativo quando urgente, data quando histórico ──────────────
import { rotuloTempo } from './clientes';

describe('rotuloTempo', () => {
  const agora = new Date('2026-08-24T15:00:00Z').getTime();

  it('até 7 dias → relativo', () => {
    expect(rotuloTempo('2026-08-24T12:00:00Z', agora)).toBe('há 3h');
    expect(rotuloTempo('2026-08-22T15:00:00Z', agora)).toBe('há 2 dias');
  });

  it('acima de 7 dias → data absoluta dd/mm/aa', () => {
    expect(rotuloTempo('2026-08-05T20:30:18Z', agora)).toBe('05/08/26');
    expect(rotuloTempo('2023-11-20T10:00:00Z', agora)).toBe('20/11/23');
  });

  it('null → null', () => {
    expect(rotuloTempo(null, agora)).toBeNull();
  });
});

// ── atividadeDoChat: o que a tabela mostra além da conversa ──────────────────
import { atividadeDoChat } from './clientes';

describe('atividadeDoChat', () => {
  const agora = Date.parse('2026-10-12T18:00:00Z');
  const msgs = [
    { timestamp: '2026-10-12T13:00:00Z', fromMe: false },
    { timestamp: '2026-10-12T13:05:00Z', fromMe: true },
    { timestamp: '2026-10-10T13:00:00Z', fromMe: false },
    { timestamp: '2026-08-01T13:00:00Z', fromMe: false },
  ];
  const equipe = [
    { login: 'ana', nome: 'Ana', ativo: true, chats: ['acme', 'outro'] },
    { login: 'bia', nome: '', ativo: true, chats: ['acme'] },
    { login: 'caio', nome: 'Caio', ativo: false, chats: ['acme'] },
  ];

  it('junta atividade do cliente em 30 dias e equipe', () => {
    const n = atividadeDoChat({ slug: 'acme', nome: 'Acme', mensagens: msgs }, equipe, agora);
    // A atividade conta só o que o cliente mandou em 30 dias.
    expect(n.atividade30d).toHaveLength(30);
    expect(n.atividade30d[29]).toBe(1);
    expect(n.atividade30d[27]).toBe(1);
    expect(n.msgsCliente30d).toBe(2);
    expect(n.equipe).toEqual(['Ana', 'bia']);
  });

  it('chat vazio sai com zeros e sem equipe', () => {
    const n = atividadeDoChat({ slug: 'solto', nome: 'Solto', mensagens: [] }, equipe, agora);
    expect(n.msgsCliente30d).toBe(0);
    expect(n.equipe).toEqual([]);
  });
});

// ── esperaDoChat: a mesma régua da Caixa, com o "Resolver" ───────────────────
import { esperaDoChat } from './clientes';

describe('esperaDoChat', () => {
  const agora = Date.parse('2026-10-12T18:00:00Z');
  const veredito = {
    reason: 'client-waiting' as const,
    waitingSince: '2026-10-12T15:00:00Z',
    timestamp: '2026-10-12T16:00:00Z',
  };

  it('cliente esperando e sem resolução: espera desde a primeira mensagem sem resposta', () => {
    expect(esperaDoChat(veredito, undefined, agora)?.waitingMs).toBe(3 * 3_600_000);
  });
  it('resolvido na Caixa depois do gatilho: não está esperando', () => {
    expect(esperaDoChat(veredito, '2026-10-12T16:00:00Z', agora)).toBeNull();
    expect(esperaDoChat(veredito, '2026-10-12T17:00:00Z', agora)).toBeNull();
  });
  it('resolvido antes de uma mensagem nova: volta a esperar', () => {
    expect(esperaDoChat(veredito, '2026-10-12T14:00:00Z', agora)).not.toBeNull();
  });
  it('sem veredito ou espera antiga demais: em dia', () => {
    expect(esperaDoChat(null, undefined, agora)).toBeNull();
    // Histórico morto de verdade: última msg também > 30d (Task 5 valida pela timestamp).
    expect(
      esperaDoChat(
        { ...veredito, waitingSince: '2026-08-01T12:00:00Z', timestamp: '2026-08-01T12:00:00Z' },
        undefined,
        agora,
      ),
    ).toBeNull();
  });

  it('esperaDoChat reativa conversa com waitingSince > 30d quando a última mensagem (timestamp) é recente', () => {
    const agora = Date.parse('2026-10-12T18:00:00Z');
    const verdict = {
      reason: 'client-waiting' as const,
      waitingSince: '2026-08-01T10:00:00Z',
      timestamp: '2026-10-12T17:50:00Z',
    };
    const sla = esperaDoChat(verdict, undefined, agora);
    expect(sla).not.toBeNull();
    expect(sla?.waitingSince).toBe('2026-08-01T10:00:00Z');
  });
});

describe('atividadeDoChat — equipe não é cliente', () => {
  it('mensagem de alguém do time não entra na atividade', () => {
    const agora = Date.parse('2026-10-12T18:00:00Z');
    const n = atividadeDoChat(
      {
        slug: 'g',
        nome: 'G',
        mensagens: [
          { timestamp: '2026-10-12T13:00:00Z', fromMe: false, papel: 'client' },
          { timestamp: '2026-10-12T13:01:00Z', fromMe: false, papel: 'team' },
          { timestamp: '2026-10-12T13:02:00Z', fromMe: false, papel: 'team' },
        ],
      },
      [],
      agora,
    );
    expect(n.atividade30d.reduce((a, b) => a + b, 0)).toBe(1);
    expect(n.msgsCliente30d).toBe(1);
  });
});
