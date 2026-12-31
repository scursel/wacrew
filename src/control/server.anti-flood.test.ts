import { EventEmitter } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AntiFlood } from '../app/anti-flood.js';
import type { WhatsAppGateway } from '../core/ports.js';
import type { FilaEnvio } from '../humano/fila.js';
import { BaileysGateway } from '../whatsapp/gateway.js';
import { startControlServer } from './server.js';

const GRUPO = '120363000000000000@g.us';
const SELF = '5511000000000@s.whatsapp.net';
let dataDir: string;
let server: import('node:http').Server | null = null;

function gatewayFalso() {
  const enviados: Array<{ jid: string; text: string }> = [];
  const gw = {
    async checkNumber() {
      throw new Error('não usado');
    },
    async sendText(jid: string, text: string) {
      enviados.push({ jid, text });
    },
  } as unknown as WhatsAppGateway;
  return { gw, enviados };
}

async function subir(gw: WhatsAppGateway, anti: AntiFlood): Promise<string> {
  server = startControlServer(gw, 0, [], undefined, undefined, undefined, anti);
  await new Promise<void>((r) => server?.once('listening', () => r()));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

const enviar = (base: string, body: unknown) =>
  fetch(`${base}/send`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), 'wac-antiflood-'));
});
afterEach(async () => {
  // O handler de /send dispara o log de recusa com appendFile fire-and-forget:
  // feche o socket e espere a escrita drenar antes de apagar o diretório, senão
  // rm() corre com o append e falha com ENOTEMPTY (flake da suíte completa).
  if (server) {
    const s = server;
    server = null;
    await new Promise<void>((resolve) => {
      s.close(() => resolve());
      s.closeAllConnections?.();
    });
  }
  await new Promise((r) => setTimeout(r, 25));
  await rm(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 20 });
});

describe('anti-flood na API de controle', () => {
  it('confirma a tentativa já entregue sem gastar outra vaga nem liberar uma mensagem nova', async () => {
    const { gw, enviados } = gatewayFalso();
    const anti = new AntiFlood({ dataDir, selfJid: () => SELF, sendText: gw.sendText.bind(gw) });
    const base = await subir(gw, anti);
    const pedido = {
      jid: GRUPO,
      text: 'orçamento',
      ator: 'painel',
      usuario: 'ana',
      idempotencia: 'original',
    };
    expect((await enviar(base, pedido)).status).toBe(200);
    const repetida = await enviar(base, pedido);
    expect(repetida.status).toBe(200);
    expect(await repetida.json()).toMatchObject({ ok: true, duplicado: true });
    expect((await enviar(base, { ...pedido, idempotencia: 'nova' })).status).toBe(429);
    expect(enviados).toHaveLength(1);
    await anti.flush();
  });

  it('recusas de intervalo retornam 429 com prazo e não bloqueiam o chat', async () => {
    const { gw, enviados } = gatewayFalso();
    const anti = new AntiFlood({ dataDir, selfJid: () => SELF, sendText: gw.sendText.bind(gw) });
    const base = await subir(gw, anti);

    const primeiro = await enviar(base, { jid: GRUPO, text: 'oi pessoal' });
    expect(primeiro.status).toBe(200);

    for (let i = 0; i < 3; i++) {
      const r = await enviar(base, { jid: GRUPO, text: `resposta ${i}` });
      expect(r.status).toBe(429);
      expect(await r.json()).toMatchObject({
        anti_flood: { regra: 'intervalo', requer_revisao: false, libera_em: expect.any(String) },
      });
    }
    expect(anti.bloqueados()).toHaveLength(0);
    expect(enviados).toEqual([{ jid: GRUPO, text: 'oi pessoal' }]);
    await anti.flush();
  });

  it('avisa no mesmo 429 que bloqueou tentativas de citar histórico e aceita liberação', async () => {
    const { gw, enviados } = gatewayFalso();
    const anti = new AntiFlood({ dataDir, selfJid: () => SELF, sendText: gw.sendText.bind(gw) });
    anti.observar({
      id: 'antiga',
      groupJid: GRUPO,
      fromMe: false,
      timestamp: new Date(Date.now() - 60 * 60_000),
    });
    const base = await subir(gw, anti);
    for (const regra of ['citacao_antiga', 'citacao_antiga', 'bloqueado']) {
      const r = await enviar(base, { jid: GRUPO, text: 'resposta', citar: 'antiga' });
      expect(r.status).toBe(429);
      expect(await r.json()).toMatchObject({
        ...(regra === 'bloqueado' ? { error: expect.stringContaining('requer_revisao=true') } : {}),
        anti_flood: {
          regra,
          requer_revisao: regra === 'bloqueado',
          ...(regra === 'bloqueado'
            ? {
                libera_em: expect.any(String),
                ler: { tool: 'ler_mensagens', args: { grupo: GRUPO, limite: 20 } },
                liberar: {
                  tool: 'liberar_anti_flood',
                  args: { grupo: GRUPO },
                  api: { metodo: 'POST', rota: '/api/anti-flood', corpo: { alvo: GRUPO } },
                },
                orientacao: expect.stringContaining('resposta legítima pendente'),
              }
            : {}),
        },
      });
    }
    expect(anti.bloqueados()).toHaveLength(1);
    const aviso = enviados.find((e) => e.jid === SELF);
    expect(aviso?.text).toMatch(/libera 120363000000000000/);
    expect(enviados.filter((e) => e.jid === GRUPO)).toHaveLength(0);
    await vi.waitFor(async () => {
      const log = (await readFile(join(dataDir, '.anti-flood.jsonl'), 'utf8')).trim().split('\n');
      expect(log).toHaveLength(3);
    });

    const resp = await fetch(`${base}/anti-flood/liberar`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ alvo: GRUPO }),
    });
    expect(resp.status).toBe(200);
    expect(await resp.json()).toMatchObject({ liberados: [GRUPO], bloqueados: [] });
    expect(anti.bloqueados()).toHaveLength(0);
    await anti.flush();
  });

  it('o envio de pessoa pelo painel não entra no bloqueio da automação', async () => {
    const { gw } = gatewayFalso();
    const anti = new AntiFlood({ dataDir, selfJid: () => SELF, sendText: gw.sendText.bind(gw) });
    const base = await subir(gw, anti);
    for (let i = 0; i < 4; i++)
      await enviar(base, { jid: GRUPO, text: `x${i}`, ator: 'painel', usuario: 'ana' });
    expect(anti.bloqueados()).toHaveLength(0);
    await anti.flush();
  });

  it('cita pelo envio direto, contabiliza a citação e recusa alvo fora do chat', async () => {
    await writeFile(
      join(dataDir, 'anti-flood.json'),
      JSON.stringify({ grupo: { intervaloMin_s: 0, citacoesPorHora: 1 } }),
    );
    const gw = new BaileysGateway(join(dataDir, 'auth'), dataDir);
    const outraConversa = '120363000000000001@g.us';
    const citada = { key: { id: 'citada', remoteJid: GRUPO } };
    const sendMessage = vi.fn().mockResolvedValue(undefined);
    Object.assign(gw, {
      sock: { sendMessage },
      recebidasRecentes: new Map([
        [GRUPO, [citada]],
        [outraConversa, [{ key: { id: 'outra', remoteJid: outraConversa } }]],
      ]),
    });
    const anti = new AntiFlood({ dataDir, selfJid: () => null, sendText: gw.sendText.bind(gw) });
    const base = await subir(gw, anti);

    const ausente = await enviar(base, { jid: GRUPO, text: 'oi', citar: 'outra' });
    expect(ausente.status).toBe(400);
    expect(await ausente.json()).toMatchObject({ error: expect.stringContaining('deste chat') });
    expect(sendMessage).not.toHaveBeenCalled();

    const comCitacao = await enviar(base, { jid: GRUPO, text: 'resposta', citar: 'citada' });
    expect(comCitacao.status).toBe(200);
    expect(sendMessage).toHaveBeenCalledWith(GRUPO, { text: 'resposta' }, { quoted: citada });

    const limite = await enviar(base, { jid: GRUPO, text: 'outra resposta', citar: 'citada' });
    expect(limite.status).toBe(429);
    expect(await limite.json()).toMatchObject({ anti_flood: { regra: 'citacoes' } });
    expect(sendMessage).toHaveBeenCalledTimes(1);
    await anti.flush();
  });

  it('reserva a vaga antes do envio terminar e barra requisição simultânea', async () => {
    let liberar!: () => void;
    const espera = new Promise<void>((resolve) => {
      liberar = resolve;
    });
    const sendText = vi.fn(async () => {
      await espera;
    });
    const gw = {
      checkNumber: async () => {
        throw new Error('não usado');
      },
      sendText,
    } as unknown as WhatsAppGateway;
    const anti = new AntiFlood({ dataDir, selfJid: () => null, sendText });
    const base = await subir(gw, anti);
    const primeiro = enviar(base, { jid: GRUPO, text: 'um' });
    await vi.waitFor(() => expect(sendText).toHaveBeenCalledTimes(1));
    const segundo = await enviar(base, { jid: GRUPO, text: 'dois' });
    expect(segundo.status).toBe(429);
    liberar();
    expect((await primeiro).status).toBe(200);
    await anti.flush();
  });

  it('o estado sobrevive a um restart', async () => {
    const { gw } = gatewayFalso();
    const anti = new AntiFlood({ dataDir, selfJid: () => SELF, sendText: gw.sendText.bind(gw) });
    anti.registrar({ jid: GRUPO, regime: 'automacao', citou: false });
    await anti.flush();
    const depois = new AntiFlood({ dataDir, selfJid: () => SELF, sendText: gw.sendText.bind(gw) });
    expect(depois.verificar({ jid: GRUPO, regime: 'automacao' }).ok).toBe(false);
    await depois.flush();
  });
});

describe('anti-flood: ticket que não enviou nada devolve a vaga', () => {
  async function subirComFila(gw: WhatsAppGateway, anti: AntiFlood, fila: EventEmitter) {
    server = startControlServer(
      gw,
      0,
      [],
      undefined,
      undefined,
      fila as unknown as FilaEnvio,
      anti,
    );
    await new Promise<void>((r) => server?.once('listening', () => r()));
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  }

  it('interrompido com 0 balões não conta para o ritmo do grupo', async () => {
    const { gw } = gatewayFalso();
    const anti = new AntiFlood({ dataDir, selfJid: () => SELF, sendText: gw.sendText.bind(gw) });
    const fila = new EventEmitter();
    const base = await subirComFila(gw, anti, fila);
    anti.registrar({ jid: GRUPO, regime: 'automacao', citou: false, ticket: 't1' });
    fila.emit('entrega', { id: 't1', jid: GRUPO, estado: 'interrompido', enviados: 0 });
    const r = await enviar(base, { jid: GRUPO, text: 'resposta de novo' });
    expect(r.status).toBe(200);
    await anti.flush();
  });

  it('interrompido depois de algum balão sair continua contando', async () => {
    const { gw } = gatewayFalso();
    const anti = new AntiFlood({ dataDir, selfJid: () => SELF, sendText: gw.sendText.bind(gw) });
    const fila = new EventEmitter();
    const base = await subirComFila(gw, anti, fila);
    anti.registrar({ jid: GRUPO, regime: 'automacao', citou: false, ticket: 't2' });
    fila.emit('entrega', { id: 't2', jid: GRUPO, estado: 'interrompido', enviados: 1 });
    const r = await enviar(base, { jid: GRUPO, text: 'resposta de novo' });
    expect(r.status).toBe(429);
    expect(await r.json()).toMatchObject({ anti_flood: { regra: 'intervalo' } });
    await anti.flush();
  });
});
