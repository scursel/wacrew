import { access, appendFile, mkdir, mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { MessageRecord } from '../core/message.js';
import { FileStore } from './fileStore.js';

let dataDir: string;

function makeRecord(id: string, text = 'oi'): MessageRecord {
  return {
    id,
    timestamp: '2026-11-26T12:00:00.000Z',
    group: 'Teste',
    groupJid: '123@g.us',
    sender: '5511999999999@s.whatsapp.net',
    senderName: 'Cliente',
    fromMe: false,
    type: 'text',
    text,
    quotedText: null,
    quotedSender: null,
    mediaPath: null,
  };
}

beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), 'wac-filestore-'));
});

afterEach(async () => {
  await rm(dataDir, { recursive: true, force: true });
});

describe('FileStore dedup acima do teto antigo (50k)', () => {
  it('não reaceita IDs antigos depois de reiniciar com > 50k linhas', async () => {
    const dir = join(dataDir, 'grande');
    await mkdir(dir, { recursive: true });
    const linhas: string[] = [];
    for (let i = 0; i < 50_005; i += 1) {
      linhas.push(JSON.stringify(makeRecord(`id-${i}`)));
    }
    await appendFile(join(dir, 'messages.jsonl'), `${linhas.join('\n')}\n`, 'utf8');

    const store = new FileStore(dataDir);
    await expect(store.saveRecord('grande', makeRecord('id-0', 'antigo'))).resolves.toBe(false);
    await expect(store.saveRecord('grande', makeRecord('id-100', 'antigo'))).resolves.toBe(false);
    await expect(store.saveRecord('grande', makeRecord('id-50000', 'recente'))).resolves.toBe(
      false,
    );
    await expect(store.saveRecord('grande', makeRecord('id-novo', 'novo'))).resolves.toBe(true);
  }, 30_000);
});

describe('FileStore dedup na escrita', () => {
  it('retorna se gravou e permite tentar de novo após erro de escrita', async () => {
    const store = new FileStore(dataDir);
    const path = join(dataDir, 'teste', 'messages.jsonl');
    await mkdir(path, { recursive: true });
    await expect(store.saveRecord('teste', makeRecord('a'))).rejects.toThrow();
    await rm(path, { recursive: true });
    await expect(store.saveRecord('teste', makeRecord('a'))).resolves.toBe(true);
    await expect(store.saveRecord('teste', makeRecord('a'))).resolves.toBe(false);
  });

  it('ignora record.id repetido na mesma instância (inclusive em chamadas concorrentes)', async () => {
    const store = new FileStore(dataDir);
    await Promise.all([
      store.saveRecord('teste', makeRecord('msg-1', 'primeira')),
      store.saveRecord('teste', makeRecord('msg-1', 'duplicada')),
    ]);
    await store.saveRecord('teste', makeRecord('msg-1', 'terceira'));
    await store.saveRecord('teste', makeRecord('msg-2', 'segunda'));

    const lines = (await readFile(join(dataDir, 'teste', 'messages.jsonl'), 'utf8'))
      .trim()
      .split('\n');
    expect(lines).toHaveLength(2);
    expect(JSON.parse(lines[0] ?? '{}').id).toBe('msg-1');
    expect(JSON.parse(lines[1] ?? '{}').id).toBe('msg-2');
  });

  it('deduplica após reiniciar (nova instância lê messages.jsonl existente)', async () => {
    const store1 = new FileStore(dataDir);
    await store1.saveRecord('teste', makeRecord('msg-a', 'antes do restart'));

    const store2 = new FileStore(dataDir);
    await store2.saveRecord('teste', makeRecord('msg-a', 'history sync pós-restart'));
    await store2.saveRecord('teste', makeRecord('msg-b', 'mensagem nova'));

    const lines = (await readFile(join(dataDir, 'teste', 'messages.jsonl'), 'utf8'))
      .trim()
      .split('\n');
    expect(lines).toHaveLength(2);
    expect(lines.map((l) => JSON.parse(l).id)).toEqual(['msg-a', 'msg-b']);
  });
});

/** Stream que entrega um pedaço e depois cai no meio do download. */
function streamQueCai(): Readable {
  let enviou = false;
  return new Readable({
    read() {
      if (!enviou) {
        enviou = true;
        this.push(Buffer.from('parcial'));
      } else {
        this.destroy(new Error('conexão caiu'));
      }
    },
  });
}

async function existeArquivo(path: string): Promise<boolean> {
  return access(path).then(
    () => true,
    () => false,
  );
}

describe('FileStore: gravação atômica de mídia/avatar', () => {
  it('saveMedia com download interrompido não deixa arquivo final nem .part', async () => {
    const store = new FileStore(dataDir);
    await expect(store.saveMedia('acme-corp', 'image', 'foto.jpg', streamQueCai())).rejects.toThrow(
      'conexão caiu',
    );
    const pasta = join(dataDir, 'acme-corp', 'image');
    expect(await existeArquivo(join(pasta, 'foto.jpg'))).toBe(false);
    expect(await readdir(pasta)).toEqual([]);
  });

  it('saveMedia com sucesso devolve o caminho relativo e grava o conteúdo', async () => {
    const store = new FileStore(dataDir);
    const caminho = await store.saveMedia(
      'acme-corp',
      'image',
      'foto.jpg',
      Readable.from([Buffer.from('conteudo completo')]),
    );
    expect(caminho).toBe('acme-corp/image/foto.jpg');
    expect(await readFile(join(dataDir, caminho), 'utf8')).toBe('conteudo completo');
    expect(await readdir(join(dataDir, 'acme-corp', 'image'))).toEqual(['foto.jpg']);
  });

  it('saveAvatar com download interrompido não deixa avatar.jpg nem .part', async () => {
    const store = new FileStore(dataDir);
    await expect(store.saveAvatar('acme-corp', streamQueCai())).rejects.toThrow('conexão caiu');
    const pasta = join(dataDir, 'acme-corp');
    expect(await existeArquivo(join(pasta, 'avatar.jpg'))).toBe(false);
    expect(await readdir(pasta)).toEqual([]);
  });

  it('saveAvatar com sucesso grava avatar.jpg', async () => {
    const store = new FileStore(dataDir);
    await store.saveAvatar('acme-corp', Readable.from([Buffer.from('foto')]));
    expect(await readFile(join(dataDir, 'acme-corp', 'avatar.jpg'), 'utf8')).toBe('foto');
  });
});
