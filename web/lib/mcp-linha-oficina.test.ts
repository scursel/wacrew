import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// E2E multi-linha: o MESMO slug `grupo-x` existe na principal e na oficina.
// Com `linha=oficina`, leitura e escrita têm de atingir a oficina — nunca a principal.
let tmp = '';
let client: Client;

const msg = (id: string, texto: string, ts: string, group: string) =>
  `${JSON.stringify({
    id,
    timestamp: ts,
    group,
    groupJid: '120363000000000001@g.us',
    sender: '5511999999999',
    senderName: 'Cliente',
    fromMe: false,
    type: 'text',
    text: texto,
    mediaPath: null,
  })}\n`;

async function chamar(nome: string, args: Record<string, unknown>): Promise<unknown> {
  const r = (await client.callTool({ name: nome, arguments: args })) as {
    isError?: boolean;
    content: Array<{ type: string; text?: string }>;
  };
  const txt = r.content.find((c) => c.type === 'text')?.text ?? '';
  if (r.isError) throw new Error(`${nome} falhou: ${txt}`);
  try {
    return JSON.parse(txt);
  } catch {
    return txt;
  }
}

beforeAll(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'wac-oficina-'));
  const data = join(tmp, 'data');
  await mkdir(join(data, 'grupo-x'), { recursive: true });
  await mkdir(join(data, 'linhas', 'oficina', 'grupo-x'), { recursive: true });
  await writeFile(
    join(data, '.linhas.json'),
    JSON.stringify({
      versao: 1,
      linhas: [
        { id: 'principal', rotulo: 'Principal', cor: 'accent', ultimos4: '1111', controlPort: 4310, dataDir: '.', authDir: '../auth', groupsConfig: '../groups.config.json', padrao: true, ativa: true },
        { id: 'oficina', rotulo: 'Oficina', cor: 'warn', ultimos4: '2222', controlPort: 4311, dataDir: 'linhas/oficina', authDir: '../auth/oficina', groupsConfig: '../groups-oficina.config.json', padrao: false, ativa: true },
      ],
    }),
  );
  await writeFile(join(data, 'grupo-x', 'messages.jsonl'), msg('p1', 'texto da principal', '2026-12-05T10:00:00.000Z', 'Grupo X'));
  await writeFile(
    join(data, 'linhas', 'oficina', 'grupo-x', 'messages.jsonl'),
    msg('o1', 'texto da oficina', '2026-12-05T11:00:00.000Z', 'Grupo X'),
  );
  await writeFile(join(tmp, 'groups.config.json'), JSON.stringify([{ id: '111@g.us', name: 'Grupo X', watch: true, slug: 'grupo-x' }]));
  await writeFile(join(tmp, 'groups-oficina.config.json'), JSON.stringify([{ id: '222@g.us', name: 'Grupo X', watch: true, slug: 'grupo-x' }]));

  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [resolve('node_modules/tsx/dist/cli.mjs'), resolve('web/mcp/server.ts')],
    env: {
      ...(process.env as Record<string, string>),
      WAC_DATA_DIR: data,
      WAC_GROUPS_CONFIG: join(tmp, 'groups.config.json'),
      WAC_MCP_REMOTE: '',
      WAC_MCP_HTTP_PORT: '',
      WAC_CONTROL_PORT: '9',
    },
    stderr: 'ignore',
  });
  client = new Client({ name: 'teste-oficina', version: '0.0.0' });
  await client.connect(transport);
}, 120_000);

afterAll(async () => {
  await client?.close();
  if (tmp) await rm(tmp, { recursive: true, force: true });
});

describe('MCP: linha=oficina lê e grava a linha certa com slug homônimo', () => {
  it('ler_mensagens com linha=oficina lê a conversa da oficina', async () => {
    const r = (await chamar('ler_mensagens', { grupo: 'grupo-x', linha: 'oficina' })) as { mensagens?: Array<{ texto?: string }> } | unknown[];
    const lista = Array.isArray(r) ? r : (r.mensagens ?? []);
    const texto = JSON.stringify(lista);
    expect(texto).toContain('texto da oficina');
    expect(texto).not.toContain('texto da principal');
  });

  it('buscar sem grupo com linha=oficina varre só a oficina', async () => {
    const r = (await chamar('buscar', { texto: 'oficina', linha: 'oficina' })) as { encontrados: number };
    expect(r.encontrados).toBe(1);
    const rp = (await chamar('buscar', { texto: 'principal', linha: 'oficina' })) as { encontrados: number };
    expect(rp.encontrados).toBe(0);
  });

  it('anotar/silenciar com linha=oficina gravam na chave composta da oficina', async () => {
    await chamar('anotar', { grupo: 'grupo-x', linha: 'oficina', nota: 'nota da oficina' });
    await chamar('silenciar_grupo', { grupo: 'grupo-x', linha: 'oficina', silenciar: true });
    const triage = JSON.parse(await readFile(join(tmp, 'data', '.triage.json'), 'utf8')) as {
      notes: Record<string, string>;
      muted: Record<string, boolean>;
    };
    expect(triage.notes['oficina--grupo-x']).toBe('nota da oficina');
    expect(triage.notes['grupo-x']).toBeUndefined();
    expect(triage.muted['oficina--grupo-x']).toBe(true);
    expect(triage.muted['grupo-x']).toBeUndefined();
  });

  it('ler_notas com linha=oficina lê a nota da oficina', async () => {
    const r = (await chamar('ler_notas', { grupo: 'grupo-x', linha: 'oficina' })) as { nota: string | null };
    expect(r.nota).toBe('nota da oficina');
  });
});
