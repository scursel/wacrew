import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { assertPublicHttpUrl, downloadPublicUrl, isBlockedIp, postPublicUrl } from './safe-url';

describe('isBlockedIp', () => {
  it('bloqueia loopback, privadas, link-local/metadados e CGNAT', () => {
    for (const ip of [
      '127.0.0.1',
      '10.0.0.5',
      '172.16.0.1',
      '172.31.255.255',
      '192.168.1.1',
      '169.254.169.254', // metadados da nuvem
      '100.64.0.1', // CGNAT / Tailscale
      '0.0.0.0',
      '::1',
      'fe80::1',
      'fd00::1',
      '::ffff:127.0.0.1', // IPv4 mapeado em IPv6
      '::ffff:7f00:1', // o mesmo, em hexa (é como o URL normaliza)
      '::ffff:a9fe:a9fe', // metadados, mapeado em hexa
      '::127.0.0.1', // IPv4-compatível (legado)
      '64:ff9b::a9fe:a9fe', // NAT64 apontando pros metadados
      '2002:7f00:1::', // 6to4 embutindo 127.0.0.1
      '224.0.0.1', // multicast
      '239.255.255.250',
      '240.0.0.1', // reservada
      '255.255.255.255',
      '198.18.0.1', // benchmark
      '192.0.0.8',
      'ff02::1', // multicast IPv6
      'fec0::1', // site-local
      'nao-e-ip',
    ]) {
      expect(isBlockedIp(ip), ip).toBe(true);
    }
  });

  it('libera IPs públicos', () => {
    for (const ip of [
      '8.8.8.8',
      '1.1.1.1',
      '172.32.0.1',
      '93.184.216.34',
      '2606:4700::1111',
      '::ffff:8.8.8.8',
      '2002:808:808::', // 6to4 de IP público
    ]) {
      expect(isBlockedIp(ip), ip).toBe(false);
    }
  });
});

describe('assertPublicHttpUrl', () => {
  it('rejeita esquema não-http', async () => {
    await expect(assertPublicHttpUrl('file:///etc/passwd')).rejects.toThrow('http(s)');
    await expect(assertPublicHttpUrl('nao-e-url')).rejects.toThrow('inválida');
  });

  it('rejeita host que resolve pra loopback', async () => {
    await expect(assertPublicHttpUrl('http://127.0.0.1:4310/send-media')).rejects.toThrow(
      'interno/privado',
    );
    await expect(assertPublicHttpUrl('http://169.254.169.254/latest/meta-data/')).rejects.toThrow(
      'interno/privado',
    );
  });
});

describe('assertPublicHttpUrl com IPv6 literal', () => {
  it('rejeita [::1] e IPv4 mapeado em hexa pelo motivo certo', async () => {
    await expect(assertPublicHttpUrl('http://[::1]:4310/')).rejects.toThrow('interno/privado');
    await expect(assertPublicHttpUrl('http://[::ffff:127.0.0.1]/')).rejects.toThrow(
      'interno/privado',
    );
  });
});

describe('downloadPublicUrl', () => {
  const servers: Server[] = [];
  afterEach(async () => {
    for (const s of servers.splice(0)) await new Promise<void>((r) => s.close(() => r()));
  });

  async function subir(handler: Parameters<typeof createServer>[1]): Promise<string> {
    const s = createServer(handler);
    servers.push(s);
    await new Promise<void>((r) => s.listen(0, '127.0.0.1', () => r()));
    return `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
  }
  // No teste o servidor é local: libera 127.0.0.1 e mantém o resto da regra.
  const soLocal = (ip: string) => ip !== '127.0.0.1' && isBlockedIp(ip);

  it('baixa o corpo', async () => {
    const base = await subir((_q, r) => r.end('conteudo'));
    const buf = await downloadPublicUrl(`${base}/a`, { maxBytes: 1024, isBlocked: soLocal });
    expect(buf.toString()).toBe('conteudo');
  });

  it('valida o destino de cada redirect', async () => {
    const base = await subir((q, r) => {
      if (q.url === '/ok') return r.end('ok');
      r.writeHead(302, {
        location: q.url === '/interno' ? 'http://169.254.169.254/' : '/ok',
      }).end();
    });
    await expect(
      downloadPublicUrl(`${base}/vai`, { maxBytes: 1024, isBlocked: soLocal }),
    ).resolves.toEqual(Buffer.from('ok'));
    await expect(
      downloadPublicUrl(`${base}/interno`, { maxBytes: 1024, isBlocked: soLocal }),
    ).rejects.toMatchObject({ status: 400, message: expect.stringContaining('interno/privado') });
  });

  it('checa o IP na conexão: nome que resolve pra endereço bloqueado não conecta', async () => {
    const base = await subir((_q, r) => r.end('nao devia chegar'));
    // regra padrão: localhost resolve pra loopback, que é bloqueado no lookup do socket
    const porNome = base.replace('127.0.0.1', 'localhost');
    await expect(downloadPublicUrl(`${porNome}/a`, { maxBytes: 1024 })).rejects.toMatchObject({
      status: 400,
      message: expect.stringContaining('interno/privado'),
    });
  });

  it('corta no teto mesmo sem content-length', async () => {
    const base = await subir((_q, r) => {
      r.write(Buffer.alloc(600));
      r.end(Buffer.alloc(600));
    });
    await expect(
      downloadPublicUrl(`${base}/a`, { maxBytes: 1000, isBlocked: soLocal }),
    ).rejects.toMatchObject({ status: 413 });
  });

  it('desiste depois do tempo limite', async () => {
    const base = await subir(() => {}); // nunca responde
    await expect(
      downloadPublicUrl(`${base}/a`, { maxBytes: 1000, timeoutMs: 200, isBlocked: soLocal }),
    ).rejects.toMatchObject({ status: 504 });
  });

  it('para depois de redirects demais', async () => {
    const base = await subir((_q, r) => r.writeHead(302, { location: '/de-novo' }).end());
    await expect(
      downloadPublicUrl(`${base}/a`, { maxBytes: 1000, maxRedirects: 2, isBlocked: soLocal }),
    ).rejects.toMatchObject({ status: 502, message: 'redirects demais' });
  });
});

it('bloqueia POST de webhook para loopback antes de conectar', async () => {
  await expect(postPublicUrl('http://127.0.0.1:1234/', '{}', {}, 1000)).rejects.toMatchObject({
    status: 400,
  });
});
