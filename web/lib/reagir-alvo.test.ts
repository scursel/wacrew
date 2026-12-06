import { describe, expect, it } from 'vitest';
import { slugify } from './slug';
import { alvoDaReacao, pastaDoChat } from './reagir-alvo';

describe('pastaDoChat', () => {
  it('usa o slug canônico do destino (input por slug)', () => {
    expect(pastaDoChat({ slug: 'acme-corp' }, 'acme-corp')).toBe('acme-corp');
  });

  it('usa o slug canônico quando o input é o nome exato', () => {
    expect(pastaDoChat({ slug: 'acme-corp' }, 'Acme Corp')).toBe('acme-corp');
  });

  it('usa o slug canônico quando o input é jid de grupo (não slugify do jid)', () => {
    const jid = '120363000000000001@g.us';
    expect(pastaDoChat({ slug: 'acme-corp' }, jid)).toBe('acme-corp');
    expect(slugify(jid)).toBe('120363000000000001-g-us');
  });

  it('usa o slug canônico quando o input é dm-<número>', () => {
    expect(pastaDoChat({ slug: 'dm-551199999999' }, 'dm-551199999999')).toBe('dm-551199999999');
  });

  it('usa o slug canônico quando o input é jid de DM (não slugify do jid)', () => {
    const jid = '551199999999@s.whatsapp.net';
    expect(pastaDoChat({ slug: 'dm-551199999999' }, jid)).toBe('dm-551199999999');
    expect(slugify(jid)).toBe('551199999999-s-whatsapp-net');
  });

  it('fallback pra slugify quando o destino não trouxe slug', () => {
    expect(pastaDoChat({}, 'Acme Corp')).toBe('acme-corp');
  });
});

describe('alvoDaReacao', () => {
  const msgs = [
    { id: 'M1', fromMe: false, sender: '551188888888@s.whatsapp.net' },
    { id: 'M2', fromMe: true, sender: '551177777777@s.whatsapp.net' },
    { id: 'M3', fromMe: false, sender: null },
  ];

  it('resolve participant quando a msg é de terceiros', () => {
    expect(alvoDaReacao(msgs, 'M1')).toEqual({
      found: true,
      fromMe: false,
      participant: '551188888888@s.whatsapp.net',
    });
  });

  it('omite participant quando fromMe', () => {
    expect(alvoDaReacao(msgs, 'M2')).toEqual({
      found: true,
      fromMe: true,
      participant: undefined,
    });
  });

  it('participant undefined quando sender ausente', () => {
    expect(alvoDaReacao(msgs, 'M3')).toEqual({
      found: true,
      fromMe: false,
      participant: undefined,
    });
  });

  it('found:false quando msgId não está no histórico', () => {
    expect(alvoDaReacao(msgs, 'MISSING')).toEqual({ found: false });
  });
});
