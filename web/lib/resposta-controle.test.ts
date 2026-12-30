import { describe, expect, it } from 'vitest';
import {
  conexaoRecusada,
  extrasAntiFlood,
  falhaDoControle,
  lerJsonControle,
  MSG_ENVIO_INCERTO,
  MSG_ENVIO_SEM_CONEXAO,
} from './resposta-controle';

const json = (corpo: unknown, status = 200) =>
  new Response(typeof corpo === 'string' ? corpo : JSON.stringify(corpo), {
    status,
    headers: { 'content-type': 'application/json' },
  });

describe('lerJsonControle', () => {
  it('lê JSON válido e devolve null para HTML, truncado ou vazio', async () => {
    expect(await lerJsonControle(json({ ok: true }))).toEqual({ ok: true });
    expect(await lerJsonControle(json('<html>504</html>', 504))).toBeNull();
    expect(await lerJsonControle(json('{"ok":', 200))).toBeNull();
    expect(await lerJsonControle(new Response('', { status: 200 }))).toBeNull();
    expect(await lerJsonControle(json(['lista'], 200))).toEqual(['lista']);
  });
});

describe('conexaoRecusada', () => {
  it('só ECONNREFUSED prova que o pedido não chegou', () => {
    expect(conexaoRecusada(new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } }))).toBe(true);
    expect(conexaoRecusada(new TypeError('fetch failed', { cause: { code: 'ECONNRESET' } }))).toBe(false);
    expect(conexaoRecusada(new Error('outro'))).toBe(false);
    expect(conexaoRecusada(undefined)).toBe(false);
  });
});

describe('falhaDoControle', () => {
  it('recusa comprovada (4xx com erro em JSON) passa com o status, o texto e os extras', async () => {
    const res = falhaDoControle({
      status: 429,
      data: { error: 'anti-flood', anti_flood: { espera: 3 } },
      incerta: MSG_ENVIO_INCERTO,
      semConexao: MSG_ENVIO_SEM_CONEXAO,
      extras: extrasAntiFlood,
    });
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ error: 'anti-flood', anti_flood: { espera: 3 } });

    const res400 = falhaDoControle({
      status: 400,
      data: { error: 'número não existe' },
      incerta: MSG_ENVIO_INCERTO,
      semConexao: MSG_ENVIO_SEM_CONEXAO,
    });
    expect(res400.status).toBe(400);
    expect(((await res400.json()) as { error: string }).error).toBe('número não existe');
  });

  it('200 sem ok (erro em 200) vira 502 pedindo para conferir — nunca 200 com erro', async () => {
    const res = falhaDoControle({
      status: 200,
      data: { error: 'Timeout' },
      incerta: MSG_ENVIO_INCERTO,
      semConexao: MSG_ENVIO_SEM_CONEXAO,
    });
    expect(res.status).toBe(502);
    expect(((await res.json()) as { error: string }).error).toContain('Confira a conversa');
  });

  it('5xx com JSON não repassa o erro cru: vira 502 incerto', async () => {
    const res = falhaDoControle({
      status: 500,
      data: { error: 'Timeout' },
      incerta: MSG_ENVIO_INCERTO,
      semConexao: MSG_ENVIO_SEM_CONEXAO,
    });
    expect(res.status).toBe(502);
    expect(((await res.json()) as { error: string }).error).toBe(MSG_ENVIO_INCERTO);
  });

  it('resposta inválida (HTML/truncado, data null) vira 502 incerto', async () => {
    const res = falhaDoControle({
      status: 504,
      data: null,
      incerta: MSG_ENVIO_INCERTO,
      semConexao: MSG_ENVIO_SEM_CONEXAO,
    });
    expect(res.status).toBe(502);
    expect(((await res.json()) as { error: string }).error).toBe(MSG_ENVIO_INCERTO);
  });

  it('transporte: ECONNREFUSED afirma que não saiu; queda no meio pede para conferir', async () => {
    const recusada = falhaDoControle({
      status: 0,
      data: null,
      erroTransporte: new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } }),
      incerta: MSG_ENVIO_INCERTO,
      semConexao: MSG_ENVIO_SEM_CONEXAO,
    });
    expect(recusada.status).toBe(502);
    expect(((await recusada.json()) as { error: string }).error).toContain('não saiu');

    const incerta = falhaDoControle({
      status: 0,
      data: null,
      erroTransporte: new TypeError('fetch failed', { cause: { code: 'ECONNRESET' } }),
      incerta: MSG_ENVIO_INCERTO,
      semConexao: MSG_ENVIO_SEM_CONEXAO,
    });
    expect(incerta.status).toBe(502);
    expect(((await incerta.json()) as { error: string }).error).toContain('Confira a conversa');
  });
});
