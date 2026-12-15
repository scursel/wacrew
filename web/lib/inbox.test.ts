import { describe, expect, it } from 'vitest';
import type { Contacts } from './contacts';
import {
  agruparConversas,
  avaliarConversa,
  candidatosDoInbox,
  compararInboxItens,
  indiceIrmaosDm,
  itemDaConversa,
  type MensagemAvaliavel,
} from './inbox';
import { registroSintetizado } from './linhas';

const grupos = [{ slug: 'a' }, { slug: 'b' }, { slug: 'c' }];
const muted = { b: true };

describe('candidatosDoInbox', () => {
  it('dono: todos menos os silenciados (comportamento de sempre)', () => {
    expect(candidatosDoInbox(grupos, muted).map((g) => g.slug)).toEqual(['a', 'c']);
  });
  it('atendente: só os chats dele, e o silêncio do dono não esconde nada', () => {
    const r = candidatosDoInbox(grupos, muted, { slugs: new Set(['b', 'c']), ignorarSilenciados: true });
    expect(r.map((g) => g.slug)).toEqual(['b', 'c']);
  });
  it('filtro de slugs sem ignorar silenciados', () => {
    expect(candidatosDoInbox(grupos, muted, { slugs: new Set(['a', 'b']) }).map((g) => g.slug)).toEqual(['a']);
  });
});

describe('evaluateGroup: ligação, apagada e texto vazio não abrem espera', () => {
  const contatos = { names: new Map(), ownIds: new Set(['5511000000000']), teamIds: new Set(), phones: new Map(), lids: new Set(), hasSidecar: true } as Contacts;
  const msg = (id: string, timestamp: string, p: Partial<MensagemAvaliavel & { id: string }> = {}) => ({
    id, timestamp, fromMe: false, type: 'text' as const, text: 'oi', deleted: false,
    sender: '5511999999999@s.whatsapp.net', senderName: 'Fulano', ...p,
  });

  it('última mensagem sendo ligação perdida não deixa o grupo aguardando', () => {
    const msgs = [
      msg('1', '2026-10-01T10:00:00.000Z', { fromMe: true, text: 'respondido' }),
      msg('2', '2026-10-01T10:05:00.000Z', { type: 'call' as const, text: '' }),
    ];
    expect(avaliarConversa([msgs], contatos)).toBeNull();
  });

  it('mensagem apagada no fim não conta como espera', () => {
    const msgs = [
      msg('1', '2026-10-01T10:00:00.000Z', { fromMe: true, text: 'respondido' }),
      msg('2', '2026-10-01T10:05:00.000Z', { deleted: true, text: 'segredo' }),
    ];
    expect(avaliarConversa([msgs], contatos)).toBeNull();
  });

  it('texto vazio no fim não conta como espera, mas mídia (áudio) conta', () => {
    const vazio = [msg('1', '2026-10-01T10:00:00.000Z', { fromMe: true, text: 'ok' }), msg('2', '2026-10-01T10:05:00.000Z', { text: '   ' })];
    expect(avaliarConversa([vazio], contatos)).toBeNull();
    const audio = [msg('1', '2026-10-01T10:00:00.000Z', { fromMe: true, text: 'ok' }), msg('2', '2026-10-01T10:05:00.000Z', { type: 'audio' as const, text: '' })];
    expect(avaliarConversa([audio], contatos)?.reason).toBe('client-waiting');
  });
});

describe('conversa partida (DM telefone × LID) no aguardando resposta', () => {
  const tel = 'dm-5511999999999';
  const lid = 'dm-98200000000001';
  const contatos = { names: new Map(), ownIds: new Set(['5511000000000']), teamIds: new Set(), phones: new Map(), lids: new Set(), hasSidecar: true } as Contacts;
  const msg = (id: string, timestamp: string, fromMe: boolean) => ({
    id, timestamp, fromMe, type: 'text' as const, text: fromMe ? 'respondido' : 'oi',
    sender: fromMe ? '5511000000000@s.whatsapp.net' : '5511999999999@s.whatsapp.net', senderName: fromMe ? 'Você' : 'Fulano',
  });

  it('agrupa os irmãos sob o slug canônico e mantém os demais', () => {
    const canonicoDe = (s: string) => (s === lid ? tel : s);
    const r = agruparConversas([{ slug: lid }, { slug: 'grupo-a' }, { slug: tel }], canonicoDe);
    expect(r).toEqual([
      { slug: tel, membros: [{ slug: lid }, { slug: tel }] },
      { slug: 'grupo-a', membros: [{ slug: 'grupo-a' }] },
    ]);
    expect(agruparConversas([{ slug: 'a' }, { slug: 'b' }]).map((x) => x.slug)).toEqual(['a', 'b']);
  });
  it('resposta gravada no outro irmão conta: ninguém aguardando', () => {
    const doTelefone = [msg('1', '2026-10-01T10:00:00.000Z', false)];
    const doLid = [msg('2', '2026-10-01T10:05:00.000Z', true)];
    expect(avaliarConversa([doTelefone], contatos)?.reason).toBe('client-waiting');
    expect(avaliarConversa([doTelefone, doLid], contatos)).toBeNull();
  });
  it('a espera começa na 1ª mensagem sem resposta somando os dois lados, sem duplicar o mesmo id', () => {
    const doTelefone = [msg('1', '2026-10-01T10:00:00.000Z', true), msg('3', '2026-10-01T10:10:00.000Z', false)];
    const doLid = [msg('2', '2026-10-01T10:05:00.000Z', false), msg('3', '2026-10-01T10:10:00.000Z', false)];
    const v = avaliarConversa([doTelefone, doLid], contatos);
    expect(v).toMatchObject({ reason: 'client-waiting', waitingSince: '2026-10-01T10:05:00.000Z', timestamp: '2026-10-01T10:10:00.000Z' });
  });
});

describe('compararInboxItens e itemDaConversa (priorizarNovas)', () => {
  const AGORA = Date.parse('2026-12-15T12:00:00.000Z');
  const BASE = '2026-12-15T10:00:00.000Z';
  const H = 3_600_000;
  const D = 24 * H;

  it('compararInboxItens com priorizarNovas=true: novas no topo por timestamp desc, depois vistas por waitingMs desc e menção', () => {
    const itens = [
      { slug: 'visto-5d', temNova: false, timestamp: '2026-12-10T12:00:00.000Z', waitingMs: 5 * D, reason: 'client-waiting' as const },
      { slug: 'nova-10m', temNova: true, timestamp: '2026-12-15T11:50:00.000Z', waitingMs: 3 * D, reason: 'client-waiting' as const },
      { slug: 'nova-1m', temNova: true, timestamp: '2026-12-15T11:59:00.000Z', waitingMs: 2 * D, reason: 'client-waiting' as const },
    ];
    expect([...itens].sort((a, b) => compararInboxItens(a, b, true)).map((x) => x.slug)).toEqual(['nova-1m', 'nova-10m', 'visto-5d']);
    // Com priorizarNovas=false (Escritório/MCP), mantém ordem clássica por waitingMs desc
    expect([...itens].sort((a, b) => compararInboxItens(a, b, false)).map((x) => x.slug)).toEqual(['visto-5d', 'nova-10m', 'nova-1m']);
  });

  it('compararInboxItens compara timestamp por instante real (fuso -03:00 × Z)', () => {
    const itens = [
      { slug: 'z', temNova: true, timestamp: '2026-12-15T12:30:00.000Z', waitingMs: D, reason: 'client-waiting' as const },
      // 10:00-03:00 === 13:00Z > 12:30Z
      { slug: 'brt', temNova: true, timestamp: '2026-12-15T10:00:00-03:00', waitingMs: D, reason: 'client-waiting' as const },
    ];
    expect([...itens].sort((a, b) => compararInboxItens(a, b, true)).map((x) => x.slug)).toEqual(['brt', 'z']);
  });

  it('itemDaConversa: priorizarNovas=true reativa espera > 30d quando última msg é recente e preserva waitingMs total', () => {
    const verdict = {
      reason: 'client-waiting' as const,
      preview: 'oi de novo',
      who: 'Carlos',
      waitingSince: '2026-11-01T10:00:00.000Z', // 44d atrás
      timestamp: '2026-12-15T11:55:00.000Z',    // 5 min atrás
    };
    const ativo = itemDaConversa({
      slug: 'dm-tel',
      grupo: { name: 'Carlos' },
      verdict,
      chavesVisto: ['dm-tel', 'dm-lid'],
      resolvedAt: '',
      triage: { lastSeen: {}, markedUnread: {} },
      baseline: BASE,
      now: AGORA,
      priorizarNovas: true,
    });
    expect(ativo).toMatchObject({ temNova: true, waitingSince: verdict.waitingSince, ultimaMsgMs: 5 * 60_000 });
    expect(ativo!.waitingMs).toBeGreaterThan(30 * D);

    // Sem priorizarNovas (Escritório/MCP), > 30d segue descartado
    const legado = itemDaConversa({
      slug: 'dm-tel',
      grupo: { name: 'Carlos' },
      verdict,
      chavesVisto: ['dm-tel', 'dm-lid'],
      resolvedAt: '',
      triage: { lastSeen: {}, markedUnread: {} },
      baseline: BASE,
      now: AGORA,
      priorizarNovas: false,
    });
    expect(legado).toBeNull();
  });

  it('itemDaConversa: DM partida — abrir dm-tel limpa temNova do lado dm-lid; markedUnread em dm-lid ativa temNova', () => {
    const verdict = {
      reason: 'client-waiting' as const,
      preview: 'oi',
      who: 'Ana',
      waitingSince: '2026-12-13T10:00:00.000Z',
      timestamp: '2026-12-15T10:30:00.000Z',
    };
    const vistoPeloTel = itemDaConversa({
      slug: 'dm-lid',
      grupo: { name: 'Ana' },
      verdict,
      chavesVisto: ['dm-lid', 'dm-tel'],
      resolvedAt: '',
      triage: { lastSeen: { 'dm-tel': '2026-12-15T11:00:00.000Z' }, markedUnread: {} },
      baseline: BASE,
      now: AGORA,
      priorizarNovas: true,
    });
    expect(vistoPeloTel?.temNova).toBe(false);

    const marcadoNoLid = itemDaConversa({
      slug: 'dm-tel',
      grupo: { name: 'Ana' },
      verdict,
      chavesVisto: ['dm-tel', 'dm-lid'],
      resolvedAt: '',
      triage: { lastSeen: { 'dm-tel': '2026-12-15T11:00:00.000Z' }, markedUnread: { 'dm-lid': true } },
      baseline: BASE,
      now: AGORA,
      priorizarNovas: true,
    });
    expect(marcadoNoLid?.temNova).toBe(true);
  });

  it('indiceIrmaosDm: consulta pela chave completa devolve os irmãos da mesma linha, nunca de outra linha', () => {
    const contacts = { phones: new Map([['999', '5511988887777']]), lids: new Set(['999']) };
    const groups = [
      { slug: 'dm-5511988887777' },
      { slug: 'dm-999' },
      { slug: 'dm-5511988887777', linha: 'loja2', chave: 'loja2--dm-5511988887777' },
      { slug: 'grupo-x' },
    ];
    const idx = indiceIrmaosDm(groups as never, contacts as never, registroSintetizado());
    expect(idx.get('dm-999')?.sort()).toEqual(['dm-5511988887777', 'dm-999']);
    expect(idx.get('dm-5511988887777')?.sort()).toEqual(['dm-5511988887777', 'dm-999']);
    expect(idx.get('loja2--dm-5511988887777')).toEqual(['loja2--dm-5511988887777']);
    expect(idx.has('grupo-x')).toBe(false);
  });
});
