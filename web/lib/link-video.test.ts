import { describe, expect, it, vi } from 'vitest';
import { conferirLinkDeVideo, validarLinkDeVideo } from './link-video';

// DNS simulado: nada de rede real. Host desconhecido não resolve.
const DNS: Record<string, string[]> = {
  'www.instagram.com': ['157.240.1.174'],
  'instagram.com': ['157.240.1.174'],
  'www.tiktok.com': ['23.45.67.89'],
  'vm.tiktok.com': ['23.45.67.90'],
  'www.youtube.com': ['142.250.78.14'],
  // um subdomínio da lista que alguém fez apontar para a rede interna
  'interno.tiktok.com': ['10.0.0.5'],
  'meta.instagram.com': ['169.254.169.254'],
};
const resolver = vi.fn(async (host: string) => {
  const ips = DNS[host];
  if (!ips) throw new Error(`ENOTFOUND ${host}`);
  return ips;
});

describe('validarLinkDeVideo', () => {
  it('aceita Instagram, TikTok e YouTube que resolvem para IP público', async () => {
    await expect(validarLinkDeVideo('https://www.instagram.com/reel/C1abc/', { resolver })).resolves.toBeInstanceOf(URL);
    await expect(validarLinkDeVideo('https://vm.tiktok.com/ZMabc/', { resolver })).resolves.toBeInstanceOf(URL);
    await expect(validarLinkDeVideo('https://www.youtube.com/embed/x', { resolver })).resolves.toBeInstanceOf(URL);
    await expect(validarLinkDeVideo('https://WWW.Instagram.com./reel/x', { resolver })).resolves.toBeInstanceOf(URL);
  });

  it('recusa loopback, metadata e IP interno literal', async () => {
    await expect(validarLinkDeVideo('http://127.0.0.1/video.mp4', { resolver })).rejects.toThrow(/não é permitido/);
    await expect(validarLinkDeVideo('http://169.254.169.254/latest/meta-data/', { resolver })).rejects.toThrow(/não é permitido/);
    await expect(validarLinkDeVideo('http://[::1]:4310/status', { resolver })).rejects.toThrow(/não é permitido/);
    await expect(validarLinkDeVideo('http://localhost:4310/', { resolver })).rejects.toThrow(/não é permitido/);
  });

  it('recusa file:// e outros protocolos', async () => {
    await expect(validarLinkDeVideo('file:///etc/passwd', { resolver })).rejects.toThrow(/http/);
    await expect(validarLinkDeVideo('ftp://www.instagram.com/x', { resolver })).rejects.toThrow(/http/);
    await expect(validarLinkDeVideo('não é link', { resolver })).rejects.toThrow(/inválido/);
  });

  it('recusa host fora da lista, inclusive os que só imitam o nome', async () => {
    await expect(validarLinkDeVideo('https://exemplo.com/v.mp4', { resolver })).rejects.toThrow(/não é permitido/);
    await expect(validarLinkDeVideo('https://instagram.com.evil.test/reel/x', { resolver })).rejects.toThrow(/não é permitido/);
    await expect(validarLinkDeVideo('https://eviltiktok.com/x', { resolver })).rejects.toThrow(/não é permitido/);
    expect(resolver).not.toHaveBeenCalledWith('exemplo.com');
  });

  it('recusa credencial no link e porta fora do padrão', async () => {
    await expect(validarLinkDeVideo('https://www.instagram.com@127.0.0.1/x', { resolver })).rejects.toThrow(/não é permitido/);
    await expect(validarLinkDeVideo('https://user:pw@www.instagram.com/x', { resolver })).rejects.toThrow(/usuário|senha/);
    await expect(validarLinkDeVideo('https://www.instagram.com:4310/x', { resolver })).rejects.toThrow(/porta/);
  });

  it('host da lista que resolve para IP interno é recusado', async () => {
    await expect(validarLinkDeVideo('https://interno.tiktok.com/v', { resolver })).rejects.toThrow(/interno/);
    await expect(validarLinkDeVideo('https://meta.instagram.com/v', { resolver })).rejects.toThrow(/interno/);
  });

  it('host que não resolve é recusado', async () => {
    await expect(validarLinkDeVideo('https://nada.tiktok.com/v', { resolver })).rejects.toThrow(/resolve/);
  });
});

describe('conferirLinkDeVideo: segue os redirects e valida cada salto', () => {
  const redirect = (location: string, status = 301) => new Response(null, { status, headers: { location } });

  it('link curto do TikTok que redireciona para o TikTok passa e devolve o link original', async () => {
    const fetchFn = vi.fn().mockResolvedValueOnce(redirect('https://www.tiktok.com/@x/video/1')).mockResolvedValueOnce(new Response(null, { status: 200 }));
    await expect(conferirLinkDeVideo('https://vm.tiktok.com/ZMabc/', { resolver, fetchFn })).resolves.toBe('https://vm.tiktok.com/ZMabc/');
    expect(fetchFn).toHaveBeenCalledTimes(2);
    expect(fetchFn.mock.calls[0][1]).toMatchObject({ method: 'HEAD', redirect: 'manual' });
  });

  it('redirect para IP interno é recusado antes de qualquer pedido a ele', async () => {
    const fetchFn = vi.fn().mockResolvedValueOnce(redirect('http://169.254.169.254/latest/meta-data/'));
    await expect(conferirLinkDeVideo('https://vm.tiktok.com/ZMabc/', { resolver, fetchFn })).rejects.toThrow(/não é permitido/);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('redirect relativo é resolvido contra o salto atual', async () => {
    const fetchFn = vi.fn().mockResolvedValueOnce(redirect('/accounts/login/', 302)).mockResolvedValueOnce(new Response(null, { status: 200 }));
    await conferirLinkDeVideo('https://www.instagram.com/reel/x/', { resolver, fetchFn });
    expect(fetchFn.mock.calls[1][0]).toBe('https://www.instagram.com/accounts/login/');
  });

  it('redirect para host da lista que resolve para rede interna é recusado', async () => {
    const fetchFn = vi.fn().mockResolvedValueOnce(redirect('https://interno.tiktok.com/v'));
    await expect(conferirLinkDeVideo('https://vm.tiktok.com/ZMabc/', { resolver, fetchFn })).rejects.toThrow(/interno/);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('redirects demais são recusados', async () => {
    const fetchFn = vi.fn().mockImplementation(async () => redirect('https://www.tiktok.com/loop'));
    await expect(conferirLinkDeVideo('https://www.tiktok.com/loop', { resolver, fetchFn, maxSaltos: 3 })).rejects.toThrow(/redirects demais/);
  });

  it('link proibido não gera nenhum pedido', async () => {
    const fetchFn = vi.fn();
    await expect(conferirLinkDeVideo('http://127.0.0.1:4310/status', { resolver, fetchFn })).rejects.toThrow();
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('falha de rede ao conferir recusa o link (não dá para garantir o destino)', async () => {
    const fetchFn = vi.fn().mockRejectedValue(new Error('ECONNRESET'));
    await expect(conferirLinkDeVideo('https://www.instagram.com/reel/x/', { resolver, fetchFn })).rejects.toThrow(/conferir o link/);
  });
});
