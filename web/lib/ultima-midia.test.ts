import { describe, expect, it } from 'vitest';
import type { MessageView } from './data';
import { conteudoDeMidia, escolherMidia, identificacaoMidia, ultimaMidiaPath } from './ultima-midia';

function m(p: { type: string; mediaPath?: string | null; ts: string }): MessageView {
  return {
    id: p.ts,
    group: 'G',
    timestamp: p.ts,
    type: p.type,
    text: '',
    mediaPath: p.mediaPath ?? null,
    transcript: null,
  } as MessageView;
}

const MSGS = [
  m({ type: 'text', ts: '1' }),
  m({ type: 'image', mediaPath: 'G/image/foto1.jpg', ts: '2' }),
  m({ type: 'audio', mediaPath: 'G/audio/a1.ogg', ts: '3' }),
  m({ type: 'image', mediaPath: 'G/image/foto2.jpg', ts: '4' }),
  m({ type: 'text', ts: '5' }),
];

describe('ultimaMidiaPath', () => {
  it('pega a ÚLTIMA imagem (foto2, não foto1)', () => {
    expect(ultimaMidiaPath(MSGS, ['image', 'sticker'])).toBe('G/image/foto2.jpg');
  });

  it('pega a última de outro tipo (áudio)', () => {
    expect(ultimaMidiaPath(MSGS, ['audio', 'video'])).toBe('G/audio/a1.ogg');
  });

  it('null quando não há mídia do tipo', () => {
    expect(ultimaMidiaPath(MSGS, ['document'])).toBeNull();
  });

  it('ignora mensagem do tipo certo mas sem mediaPath', () => {
    const msgs = [m({ type: 'image', mediaPath: null, ts: '1' })];
    expect(ultimaMidiaPath(msgs, ['image'])).toBeNull();
  });

  it('lista vazia → null', () => {
    expect(ultimaMidiaPath([], ['image'])).toBeNull();
  });
});

describe('identificacaoMidia', () => {
  it('identifica a mídia com path, id e hora de Brasília quando a mensagem é conhecida', () => {
    const msg = { ...m({ type: 'image', mediaPath: 'G/image/foto2.jpg', ts: '2026-06-26T01:11:00.000Z' }), id: 'ABC123' } as MessageView;
    expect(identificacaoMidia('G/image/foto2.jpg', msg)).toBe(
      'midia: G/image/foto2.jpg | id: ABC123 | hora_brt: 25/06, 22:11',
    );
  });

  it('sem a mensagem, devolve só o path', () => {
    expect(identificacaoMidia('G/image/foto2.jpg')).toBe('midia: G/image/foto2.jpg');
  });
});

describe('escolherMidia', () => {
  it('com mediaPath explícito, acha a mensagem dele (id e hora)', () => {
    const r = escolherMidia(MSGS, 'G/image/foto1.jpg', ['image']);
    expect(r?.path).toBe('G/image/foto1.jpg');
    expect(r?.msg?.id).toBe('2');
  });

  it('com mediaPath explícito que não está no chat, devolve o path sem mensagem', () => {
    expect(escolherMidia(MSGS, 'G/image/sumiu.jpg', ['image'])).toEqual({
      path: 'G/image/sumiu.jpg',
      msg: null,
    });
  });

  it('sem mediaPath, pega a última mídia dos tipos', () => {
    expect(escolherMidia(MSGS, undefined, ['image', 'sticker'])?.path).toBe('G/image/foto2.jpg');
  });

  it('sem mediaPath e sem mídia dos tipos, devolve null', () => {
    expect(escolherMidia(MSGS, undefined, ['video'])).toBeNull();
  });
});

describe('conteudoDeMidia', () => {
  const midia = { path: 'G/image/foto2.jpg', msg: { ...m({ type: 'image', mediaPath: 'G/image/foto2.jpg', ts: '2026-06-26T01:11:00.000Z' }), id: 'ABC123' } as MessageView };

  it('põe o texto de identificação logo depois das imagens', () => {
    const blocos = conteudoDeMidia([{ type: 'image', data: 'x' }], midia);
    expect(blocos).toEqual([
      { type: 'image', data: 'x' },
      { type: 'text', text: 'midia: G/image/foto2.jpg | id: ABC123 | hora_brt: 25/06, 22:11' },
    ]);
  });

  it('a nota de slug, se houver, vem por último', () => {
    const blocos = conteudoDeMidia([{ type: 'image', data: 'x' }], midia, 'slug: g');
    expect(blocos.at(-1)).toEqual({ type: 'text', text: 'slug: g' });
    expect(blocos).toHaveLength(3);
  });
});
