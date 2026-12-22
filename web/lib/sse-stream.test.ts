import { appendFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseFiltro } from './sse-filtro';
import { abrirStreamEventos, type StreamHandle, type StreamOpts } from './sse-stream';

let dir: string;
const handles: StreamHandle[] = [];

const linha = (o: object) => `${JSON.stringify(o)}\n`;
const evento = (over: object) => ({
  id: 'X',
  fromMe: false,
  sender: '5511999999999@s.whatsapp.net',
  senderName: 'Carlos',
  type: 'text',
  text: 'oi',
  ...over,
});

function abrir(over: Partial<StreamOpts> = {}) {
  const frames: string[] = [];
  const h = abrirStreamEventos(
    {
      dataDir: dir,
      slugs: ['a'],
      cursor: new Map(),
      filtro: parseFiltro(new URLSearchParams()),
      papelDe: () => 'client',
      pollMs: 30,
      heartbeatMs: 60_000,
      ...over,
    },
    (f) => frames.push(f),
  );
  handles.push(h);
  return { frames, h };
}

const dados = (frames: string[]) =>
  frames
    .filter((f) => f.startsWith('id:'))
    .map((f) => {
      const [idLine, dataLine] = f.split('\n');
      return {
        id: (idLine ?? '').slice(4),
        data: JSON.parse((dataLine ?? '').slice(6)) as Record<string, unknown>,
      };
    });

async function espera(cond: () => boolean, ms = 2000) {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error('timeout esperando evento');
    await new Promise((r) => setTimeout(r, 10));
  }
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'sse-stream-'));
  await mkdir(join(dir, 'a'));
  await mkdir(join(dir, 'b'));
  await writeFile(join(dir, 'a', 'messages.jsonl'), linha(evento({ id: 'antiga' })));
  await writeFile(join(dir, 'b', 'messages.jsonl'), '');
});

afterEach(async () => {
  for (const h of handles.splice(0)) h.close();
  await rm(dir, { recursive: true, force: true });
});

describe('abrirStreamEventos', () => {
  it('sem cursor começa do fim: só o que chega depois, com slug injetado e id = cursor', async () => {
    const { frames, h } = abrir();
    await h.drainAll();
    await appendFile(join(dir, 'a', 'messages.jsonl'), linha(evento({ id: 'nova' })));
    await espera(() => dados(frames).length === 1);
    const [e] = dados(frames);
    expect(e?.data.id).toBe('nova');
    expect(e?.data.slug).toBe('a');
    expect(e?.id).toMatch(/^a=\d+$/);
  });

  it('com cursor retoma do buraco (replay só do que faltou)', async () => {
    const primeira = Buffer.byteLength(linha(evento({ id: 'antiga' })));
    await appendFile(join(dir, 'a', 'messages.jsonl'), linha(evento({ id: 'perdida' })));
    const { frames, h } = abrir({ cursor: new Map([['a', primeira]]) });
    await h.drainAll();
    expect(dados(frames).map((e) => e.data.id)).toEqual(['perdida']);
  });

  it('cursor além do arquivo (rewrite) começa do fim sem replay', async () => {
    const { frames, h } = abrir({ cursor: new Map([['a', 999_999]]) });
    await h.drainAll();
    expect(dados(frames)).toEqual([]);
  });

  it('replay limitado às últimas N linhas avisa quantas ignorou', async () => {
    for (let i = 0; i < 5; i++) {
      await appendFile(join(dir, 'a', 'messages.jsonl'), linha(evento({ id: `m${i}` })));
    }
    const { frames, h } = abrir({ cursor: new Map([['a', 0]]), maxReplay: 2 });
    await h.drainAll();
    expect(dados(frames).map((e) => e.data.id)).toEqual(['m3', 'm4']);
    expect(frames.some((f) => f.startsWith(': replay truncado slug=a ignoradas=4'))).toBe(true);
  });

  it('várias conversas numa conexão; o id carrega o offset de cada uma', async () => {
    const { frames, h } = abrir({ slugs: ['a', 'b'] });
    await h.drainAll();
    await appendFile(join(dir, 'b', 'messages.jsonl'), linha(evento({ id: 'de-b' })));
    await espera(() => dados(frames).length === 1);
    expect(dados(frames)[0]?.data.slug).toBe('b');
    expect(dados(frames)[0]?.id).toMatch(/^a=\d+;b=\d+$/);
  });

  it('filtro ocultar=coletor segura o eco do próprio envio e deixa a resposta manual', async () => {
    const { frames, h } = abrir({ filtro: parseFiltro(new URLSearchParams('ocultar=coletor')) });
    await h.drainAll();
    await appendFile(
      join(dir, 'a', 'messages.jsonl'),
      linha(evento({ id: 'mcp', fromMe: true, origem: 'coletor' })) +
        linha(evento({ id: 'manual', fromMe: true, origem: 'celular' })),
    );
    await espera(() => dados(frames).length === 1);
    expect(dados(frames)[0]?.data.id).toBe('manual');
  });

  it('linha que não é JSON é descartada sem derrubar o stream', async () => {
    const { frames, h } = abrir();
    await h.drainAll();
    await appendFile(join(dir, 'a', 'messages.jsonl'), `lixo\n${linha(evento({ id: 'ok' }))}`);
    await espera(() => dados(frames).length === 1);
    expect(dados(frames)[0]?.data.id).toBe('ok');
  });

  it('avisa a conexão e manda ping no heartbeat', async () => {
    const { frames, h } = abrir({ heartbeatMs: 20 });
    await h.drainAll();
    expect(frames[0]).toBe(': conectado slugs=a\n\n');
    await espera(() => frames.includes(': ping\n\n'));
  });

  it('entregas: emite event: entrega (sem id) só para linhas do .entregas.jsonl com slug do stream', async () => {
    const { frames, h } = abrir({ slugs: ['chat-a'], entregas: true });
    await h.drainAll();
    await appendFile(
      join(dir, '.entregas.jsonl'),
      linha({ ts: 't', ticket: 'x', slug: 'chat-a', estado: 'interrompido', motivo: 'mensagem_nova', enviados: 1, total: 3 }) +
        linha({ ts: 't', ticket: 'y', slug: 'outro', estado: 'entregue' }),
    );
    await espera(() => frames.some((f) => f.startsWith('event: entrega')));
    const entregas = frames.filter((f) => f.startsWith('event: entrega'));
    expect(entregas).toHaveLength(1);
    expect(entregas[0]).not.toContain('id:');
    expect(entregas[0]).toContain('"ticket":"x"');
  });

  it('descobre novos slugs dinamicamente e emite edit/delete quando incluirEventos=true', async () => {
    let slugsAtuais = ['a'];
    const { frames, h } = abrir({
      slugs: ['a'],
      incluirEventos: true,
      descobrirSlugs: async () => slugsAtuais,
    });
    await h.drainAll();

    // Cria novo slug c depois de abrir o stream.
    await mkdir(join(dir, 'c'));
    await writeFile(join(dir, 'c', 'messages.jsonl'), '');
    slugsAtuais = ['a', 'c'];
    await h.drainAll();

    await appendFile(join(dir, 'c', 'messages.jsonl'), linha(evento({ id: 'msg-c1' })));
    await espera(() => dados(frames).some((d) => d.data.id === 'msg-c1'));

    await appendFile(join(dir, 'a', 'edits.jsonl'), linha({ targetId: 'antiga', newText: 'editada' }));
    await appendFile(join(dir, 'a', 'deletes.jsonl'), linha({ targetId: 'antiga', by: null }));
    await espera(
      () =>
        frames.some((f) => f.startsWith('event: edit')) &&
        frames.some((f) => f.startsWith('event: delete')),
    );
  });

  it('emite event: media com slug quando media.jsonl recebe um overlay (incluirEventos=true)', async () => {
    const { frames, h } = abrir({ slugs: ['a'], incluirEventos: true });
    await h.drainAll();
    await appendFile(
      join(dir, 'a', 'media.jsonl'),
      linha({ targetId: 'antiga', mediaPath: 'a/image/x.jpg' }),
    );
    await espera(() => frames.some((f) => f.startsWith('event: media')));
    const frame = frames.find((f) => f.startsWith('event: media'))!;
    expect(frame).not.toContain('id:');
    const payload = JSON.parse(frame.split('\n')[1]!.slice(6)) as Record<string, unknown>;
    expect(payload.slug).toBe('a');
    expect(payload.targetId).toBe('antiga');
    expect(payload.mediaPath).toBe('a/image/x.jpg');
  });

  it('close() imediato antes de iniciar() concluir não emite frames após fechamento', async () => {
    await mkdir(join(dir, 'a'), { recursive: true });
    await writeFile(join(dir, 'a', 'messages.jsonl'), linha(evento({ id: '1' })));
    const frames: string[] = [];
    const h = abrirStreamEventos(
      {
        dataDir: dir,
        slugs: ['a'],
        cursor: new Map(),
        filtro: parseFiltro(new URLSearchParams()),
        papelDe: () => 'client',
        incluirEventos: true,
      },
      (f) => frames.push(f),
    );
    h.close();
    await h.drainAll();
    expect(frames).toEqual([]);
  });
});

describe('abrirStreamEventos multi-linha (fontes)', () => {
  it('emite chave completa + linha, cursor por chave no replay, e entrega da linha certa', async () => {
    const dirOficina = join(dir, 'linhas-oficina');
    await mkdir(join(dirOficina, 'dm-1'), { recursive: true });
    await writeFile(join(dirOficina, 'dm-1', 'messages.jsonl'), linha(evento({ id: 'of1', text: 'da oficina' })));
    const fontes = [
      { linha: 'principal', dataDir: dir, slugs: ['a'], padrao: true },
      { linha: 'oficina', dataDir: dirOficina, slugs: ['dm-1'], padrao: false },
    ];

    // Replay com cursor pela chave: a mensagem antiga da Oficina volta com a chave.
    const rep = abrir({ slugs: [], fontes, cursor: new Map([['oficina--dm-1', 0]]) });
    await espera(() => dados(rep.frames).some((d) => d.data.id === 'of1'));
    const frameOf = dados(rep.frames).find((d) => d.data.id === 'of1')!;
    expect(frameOf.data).toMatchObject({ slug: 'oficina--dm-1', linha: 'oficina' });
    rep.h.close();

    // Ao vivo: mensagem nova e entrega da linha saem com slug=chave + linha.
    const aoVivo = abrir({ slugs: [], fontes, entregas: true });
    await aoVivo.h.drainAll();
    await appendFile(join(dirOficina, 'dm-1', 'messages.jsonl'), linha(evento({ id: 'of2', text: 'nova' })));
    await appendFile(join(dirOficina, '.entregas.jsonl'), linha({ ticket: 't1', slug: 'dm-1', estado: 'entregando', ts: '2026-10-08T12:00:00Z' }));
    await espera(() => dados(aoVivo.frames).some((d) => d.data.id === 'of2'));
    expect(dados(aoVivo.frames).find((d) => d.data.id === 'of2')!.data).toMatchObject({ slug: 'oficina--dm-1', linha: 'oficina' });
    await espera(() => aoVivo.frames.some((f) => f.startsWith('event: entrega')));
    const frameEntrega = aoVivo.frames.find((f) => f.startsWith('event: entrega'))!;
    expect(JSON.parse(frameEntrega.split('\n')[1].slice(6))).toMatchObject({ slug: 'oficina--dm-1', linha: 'oficina', ticket: 't1' });
    // A principal não ganhou linha indevida no slug.
    await appendFile(join(dir, 'a', 'messages.jsonl'), linha(evento({ id: 'p9', text: 'principal' })));
    await espera(() => dados(aoVivo.frames).some((d) => d.data.id === 'p9'));
    expect(dados(aoVivo.frames).find((d) => d.data.id === 'p9')!.data).toMatchObject({ slug: 'a', linha: 'principal' });
  });
});

describe('abrirStreamEventos item 32: fonte nova, remoção e presença', () => {
  it('fonte nova começa no fim do arquivo (sem reemitir o passado)', async () => {
    await mkdir(join(dir, 'c'));
    await writeFile(join(dir, 'c', 'messages.jsonl'), linha(evento({ id: 'velha' })));
    const fontes = [{ linha: 'principal', dataDir: dir, slugs: ['a'], padrao: true }];
    const { frames, h } = abrir({
      slugs: [],
      fontes: [...fontes],
      descobrirFontes: async () => [
        ...fontes,
        { linha: 'principal', dataDir: dir, slugs: ['a', 'c'], padrao: true },
      ],
    });
    await h.drainAll();
    expect(dados(frames).some((d) => d.data.id === 'velha')).toBe(false);
    await appendFile(join(dir, 'c', 'messages.jsonl'), linha(evento({ id: 'nova-c' })));
    await espera(() => dados(frames).some((d) => d.data.id === 'nova-c'));
    // não duplica em polls seguintes
    await h.drainAll();
    expect(dados(frames).filter((d) => d.data.id === 'nova-c')).toHaveLength(1);
  });

  it('slug removido da descoberta para de emitir', async () => {
    let atuais = ['a', 'b'];
    const { frames, h } = abrir({
      slugs: ['a'],
      descobrirSlugs: async () => atuais,
    });
    await h.drainAll();
    await appendFile(join(dir, 'b', 'messages.jsonl'), linha(evento({ id: 'b1' })));
    await espera(() => dados(frames).some((d) => d.data.id === 'b1'));
    atuais = ['a'];
    await h.drainAll();
    await appendFile(join(dir, 'b', 'messages.jsonl'), linha(evento({ id: 'b2' })));
    await new Promise((r) => setTimeout(r, 120));
    await h.drainAll();
    expect(dados(frames).some((d) => d.data.id === 'b2')).toBe(false);
    // a continua chegando
    await appendFile(join(dir, 'a', 'messages.jsonl'), linha(evento({ id: 'a2' })));
    await espera(() => dados(frames).some((d) => d.data.id === 'a2'));
  });

  it('emite event: presence para slugs conhecidos quando .presence.json muda', async () => {
    const { frames, h } = abrir({ slugs: ['a'], presencas: true });
    await h.drainAll();
    await writeFile(
      join(dir, '.presence.json'),
      JSON.stringify({
        version: 1,
        updatedAt: '',
        presences: {
          a: { chatJid: '1@s.whatsapp.net', participant: '5511999999999@s.whatsapp.net', state: 'composing', lastSeen: null, updatedAt: Date.now() },
          outro: { chatJid: '2@s.whatsapp.net', participant: '', state: 'available', lastSeen: null, updatedAt: Date.now() },
        },
      }),
    );
    await espera(() => frames.some((f) => f.startsWith('event: presence')));
    const ev = frames.filter((f) => f.startsWith('event: presence'));
    expect(ev).toHaveLength(1);
    expect(ev[0]).toContain('"slug":"a"');
    expect(ev[0]).toContain('"status":"typing"');
  });
});
