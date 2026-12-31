import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Bubble } from '../app/components/chat/Bubble';
import { RotasPainelProvider } from '../app/components/RotasPainel';
import type { MessageView } from './data';
import { descricaoImagem } from './midia-imagem';

describe('descricaoImagem', () => {
  it.each(['image', 'sticker'] as const)('usa a legenda de %s quando disponível', (tipo) => {
    expect(descricaoImagem(tipo, '  Diagrama da Acme Corp  ', 'Acme Corp')).toBe(
      'Diagrama da Acme Corp',
    );
  });

  it.each(['', ' \n\t '])('identifica imagem e remetente sem legenda (%j)', (legenda) => {
    expect(descricaoImagem('image', legenda, 'Acme Corp')).toBe('Imagem de Acme Corp');
  });

  it.each(['', ' \n\t '])('identifica figurinha e remetente sem legenda (%j)', (legenda) => {
    expect(descricaoImagem('sticker', legenda, 'Acme Corp')).toBe('Figurinha de Acme Corp');
  });
});

describe('Bubble: imagens acessíveis', () => {
  const mensagem: MessageView = {
    id: 'imagem-teste',
    timestamp: '2026-01-01T12:00:00Z',
    group: 'acme',
    groupJid: '120363000000000001@g.us',
    sender: '551199999999@s.whatsapp.net',
    senderName: 'Acme Corp',
    type: 'image',
    text: '',
    quotedText: null,
    mediaPath: 'acme/imagem.png',
    transcript: null,
    reactions: [],
    receipt: null,
    poll: null,
  };
  const contacts = { names: new Map(), mine: new Set<string>(), team: new Set<string>() };

  function renderizar(m: MessageView) {
    return renderToStaticMarkup(createElement(Bubble, { slug: 'acme', m, contacts, autoria: null, loginAtendente: null, contaEsperada: '@dono:admin' }));
  }

  it('oferece um único menu acessível e não deixa ações depois de apagar', () => {
    expect(renderizar(mensagem).match(/aria-haspopup="menu"/g)).toHaveLength(1);
    expect(renderizar({ ...mensagem, deleted: true })).not.toContain('aria-haspopup="menu"');
  });

  it.each(['image', 'sticker'] as const)('oferece descrição para %s', (type) => {
    const html = renderizar({ ...mensagem, type });
    const descricao = type === 'image' ? 'Imagem de Acme Corp' : 'Figurinha de Acme Corp';
    expect(html).toContain(`alt="${descricao}"`);
    // Neste fork a imagem amplia num lightbox (botão), não num link de nova aba.
    if (type === 'image') expect(html).toContain('title="Ampliar imagem"');
  });

  it('usa a legenda e escapa conteúdo no HTML', () => {
    const html = renderizar({ ...mensagem, text: 'Diagrama <Acme> & detalhes' });
    expect(html).toContain('alt="Diagrama &lt;Acme&gt; &amp; detalhes"');
  });

  it('não oferece um link quando não há arquivo', () => {
    const html = renderizar({ ...mensagem, mediaPath: null });
    expect(html).toContain('imagem indisponível');
    expect(html).not.toContain('target="_blank"');
  });

  it('respeita a rota de mídia da área de atendimento', () => {
    const html = renderToStaticMarkup(
      createElement(RotasPainelProvider, {
        modo: 'atendimento',
        children: createElement(Bubble, { slug: 'acme', m: mensagem, contacts, autoria: null, loginAtendente: 'bia', contaEsperada: 'bia@1' }),
      }),
    );
    expect(html).toContain('src="/api/atendimento/midia/acme/imagem.png"');
  });
});
