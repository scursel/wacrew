import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// E2E: sobe o MCP de verdade (stdio) com um grupo renomeado num diretório temporário
// e chama as tools de leitura pelo nome novo, pelo slug antigo e pelo jid.
const SLUG = 'acme-corp';
const JID = '120363000000000001@g.us';
const NOME_NOVO = 'Acme Corp ATÉ 16/08';

let dir = '';
let client: Client;

function msg(id: string, texto: string, ts: string) {
  return {
    id,
    timestamp: ts,
    group: NOME_NOVO,
    groupJid: JID,
    sender: '5511999999999',
    senderName: 'Cliente',
    fromMe: false,
    type: 'text',
    text: texto,
    mediaPath: null,
  };
}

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
  dir = await mkdtemp(join(tmpdir(), 'wac-renomeado-'));
  const dados = join(dir, 'data');
  await mkdir(join(dados, SLUG), { recursive: true });
  await writeFile(
    join(dir, 'groups.config.json'),
    JSON.stringify([{ id: JID, name: NOME_NOVO, watch: true, slug: SLUG }]),
  );
  await writeFile(
    join(dados, SLUG, 'messages.jsonl'),
    [
      msg('m1', 'orçamento aprovado pelo cliente', '2026-12-05T10:00:00.000Z'),
      msg('m2', 'entrega marcada para sexta', '2026-12-05T11:00:00.000Z'),
    ]
      .map((m) => JSON.stringify(m))
      .join('\n') + '\n',
  );
  await writeFile(join(dados, '.triage.json'), JSON.stringify({ notes: { [SLUG]: 'cliente pediu prazo' } }));

  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [resolve('node_modules/tsx/dist/cli.mjs'), resolve('web/mcp/server.ts')],
    env: {
      ...(process.env as Record<string, string>),
      WAC_DATA_DIR: dados,
      WAC_GROUPS_CONFIG: join(dir, 'groups.config.json'),
      WAC_MCP_REMOTE: '',
      WAC_MCP_HTTP_PORT: '',
    },
    stderr: 'ignore',
  });
  client = new Client({ name: 'teste-renomeado', version: '0.0.0' });
  await client.connect(transport);
}, 120_000);

afterAll(async () => {
  await client?.close();
  if (dir) await rm(dir, { recursive: true, force: true });
});

describe('MCP: grupo renomeado é achado por slug, nome novo e jid', () => {
  for (const [rotulo, grupo] of [
    ['slug estável', SLUG],
    ['nome novo', NOME_NOVO],
    ['jid', JID],
  ] as const) {
    it(`buscar acha o histórico pelo ${rotulo}`, async () => {
      const r = (await chamar('buscar', { grupo, texto: 'orçamento' })) as { encontrados: number };
      expect(r.encontrados).toBe(1);
    });

    it(`resumo_do_dia lê o dia pelo ${rotulo}`, async () => {
      const r = (await chamar('resumo_do_dia', { grupo, data: '2026-12-05' })) as { grupo: string; total?: number; mensagens?: unknown[] };
      const total = r.total ?? r.mensagens?.length ?? 0;
      expect(total).toBe(2);
      expect(r.grupo).toBe(grupo);
    });

    it(`ler_notas lê a nota pelo ${rotulo}`, async () => {
      const r = (await chamar('ler_notas', { grupo })) as { grupo: string; nota: string | null };
      expect(r.nota).toBe('cliente pediu prazo');
      expect(r.grupo).toBe(grupo);
    });

    it(`ler_mensagens lê o histórico pelo ${rotulo}`, async () => {
      const r = (await chamar('ler_mensagens', { grupo })) as { mensagens?: unknown[] } | unknown[];
      const lista = Array.isArray(r) ? r : (r.mensagens ?? []);
      expect(lista.length).toBe(2);
    });
  }

  it('devolve nota_slug quando a entrada foi traduzida', async () => {
    const r = (await chamar('buscar', { grupo: NOME_NOVO, texto: 'orçamento' })) as { nota_slug?: string };
    expect(r.nota_slug).toContain(SLUG);
  });
});
