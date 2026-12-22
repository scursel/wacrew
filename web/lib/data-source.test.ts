import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

beforeEach(() => {
  vi.resetModules();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('modo LOCAL (sem flag) — delega à lib, não toca a rede', () => {
  it('dsGroupMessages não chama fetch e devolve o que a lib local devolve', async () => {
    vi.stubEnv('WAC_CLOUD_URL', '');
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    vi.doMock('./data', () => ({
      readGroupMessages: vi.fn(async () => [{ id: 'm1' }]),
      listGroups: vi.fn(async () => []),
    }));
    const { dsGroupMessages } = await import('./data-source');
    expect(await dsGroupMessages('g')).toEqual([{ id: 'm1' }]);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe('modo REMOTO (flag=1) — busca via HTTP', () => {
  beforeEach(() => {
    vi.stubEnv('WAC_MCP_REMOTE', '1');
    vi.stubEnv('WAC_CLOUD_URL', 'https://nuvem.exemplo');
    vi.stubEnv('WAC_CLOUD_USER', 'u');
    vi.stubEnv('WAC_CLOUD_PASS', 'p');
  });

  it('dsGroupMessages chama /api/messages com all=1 (histórico inteiro, igual ao modo local)', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(JSON.stringify([{ id: 'r1' }]), { status: 200 }));
    const { dsGroupMessages } = await import('./data-source');
    expect(await dsGroupMessages('meu-grupo')).toEqual([{ id: 'r1' }]);
    expect(fetchSpy).toHaveBeenCalledWith(
      'https://nuvem.exemplo/api/messages?slug=meu-grupo&all=1',
      expect.objectContaining({ headers: expect.any(Object) }),
    );
  });

  it('dsContacts rehidrata os Maps/Sets de /api/contacts/raw', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          names: [['123', 'Fulano']],
          ownIds: ['999'],
          teamIds: ['123'],
          phones: [['123', '5511999']],
          lids: ['abc'],
          hasSidecar: true,
        }),
        { status: 200 },
      ),
    );
    const { dsContacts } = await import('./data-source');
    const c = await dsContacts();
    expect(c.names.get('123')).toBe('Fulano');
    expect(c.ownIds.has('999')).toBe(true);
    expect(c.teamIds.has('123')).toBe(true);
    expect(c.phones.get('123')).toBe('5511999');
    expect(c.lids.has('abc')).toBe(true);
    expect(c.hasSidecar).toBe(true);
  });

  it('dsTriage busca /api/triage', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ autonomo: { g: true } }), { status: 200 }),
    );
    const { dsTriage } = await import('./data-source');
    expect((await dsTriage()).autonomo).toEqual({ g: true });
  });

  it('dsSetAutonomo faz POST /api/triage {action:autonomo}', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response('{"ok":true}', { status: 200 }));
    const { dsSetAutonomo } = await import('./data-source');
    await dsSetAutonomo('meu-grupo', true);
    expect(fetchSpy).toHaveBeenCalledWith(
      'https://nuvem.exemplo/api/triage',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ action: 'autonomo', slug: 'meu-grupo', value: true }),
      }),
    );
  });

  it('dsSetTypos POSTa action typos no /api/triage', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    const { dsSetTypos } = await import('./data-source');
    await dsSetTypos('meu-grupo', true);
    expect(fetchSpy).toHaveBeenCalledWith(
      'https://nuvem.exemplo/api/triage',
      expect.objectContaining({ body: JSON.stringify({ action: 'typos', slug: 'meu-grupo', value: true }) }),
    );
  });

  it('dsSend faz POST /api/send', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response('{"ok":true}', { status: 200 }));
    const { dsSend } = await import('./data-source');
    await dsSend('x@g.us', 'oi');
    expect(fetchSpy).toHaveBeenCalledWith(
      'https://nuvem.exemplo/api/send',
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ jid: 'x@g.us', text: 'oi' }) }),
    );
  });

  it('dsEditarPerfil faz POST /api/profile', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response('{"ok":true}', { status: 200 }));
    const { dsEditarPerfil } = await import('./data-source');
    await dsEditarPerfil({ status: 'fora do expediente' });
    expect(fetchSpy).toHaveBeenCalledWith(
      'https://nuvem.exemplo/api/profile',
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ status: 'fora do expediente' }) }),
    );
  });

  it('dsSend repassa humano/slug/typos no body do /api/send', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    const { dsSend } = await import('./data-source');
    await dsSend('120363000000000001@g.us', 'oi', { humano: true, slug: 'meu-grupo', typos: false });
    expect(fetchSpy).toHaveBeenCalledWith(
      'https://nuvem.exemplo/api/send',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ jid: '120363000000000001@g.us', text: 'oi', humano: true, slug: 'meu-grupo', typos: false }),
      }),
    );
  });

  it('dsEditMessage chama /api/edit-message', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    const { dsEditMessage } = await import('./data-source');
    await dsEditMessage('120363000000000001@g.us', 'ABC123', 'texto corrigido');
    expect(fetchSpy).toHaveBeenCalledWith('https://nuvem.exemplo/api/edit-message', expect.anything());
  });

  it('dsReact chama /api/react', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    const { dsReact } = await import('./data-source');
    await dsReact('120363000000000001@g.us', 'ABC123', '👍');
    expect(fetchSpy).toHaveBeenCalledWith('https://nuvem.exemplo/api/react', expect.anything());
  });

  it('dsSendMedia remoto sobe os BYTES do arquivo local via multipart (não o path)', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'wac-send-'));
    const file = join(dir, 'foto.jpg');
    const bytes = Buffer.from('conteudo-binario-fake-da-imagem');
    await writeFile(file, bytes);
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response('{"ok":true}', { status: 200 }));
    const { dsSendMedia } = await import('./data-source');
    await dsSendMedia({ jid: 'x@g.us', kind: 'image', path: file, caption: 'oi', mimetype: 'image/jpeg', fileName: 'foto.jpg' });
    const [url, init] = fetchSpy.mock.calls[0]!;
    expect(url).toBe('https://nuvem.exemplo/api/send-media-json');
    const form = (init as RequestInit).body as FormData;
    expect(form).toBeInstanceOf(FormData);
    expect(form.get('jid')).toBe('x@g.us');
    expect(form.get('kind')).toBe('image');
    expect(form.get('caption')).toBe('oi');
    expect(form.get('mimetype')).toBe('image/jpeg');
    const fileField = form.get('file');
    expect(fileField).toBeInstanceOf(Blob);
    expect(Buffer.from(await (fileField as Blob).arrayBuffer())).toEqual(bytes);
  });

  it('dsSendMedia remoto encaminha o path (JSON) quando o arquivo não existe no disco local', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response('{"ok":true}', { status: 200 }));
    const { dsSendMedia } = await import('./data-source');
    await dsSendMedia({ jid: 'x@g.us', kind: 'image', path: '/nao/existe/aqui.jpg' });
    const body = JSON.parse((fetchSpy.mock.calls[0]![1] as RequestInit).body as string);
    expect(body.path).toBe('/nao/existe/aqui.jpg');
    expect(body.dataBase64).toBeUndefined();
  });

  it('mediaPath relativo não baixado: caminhoEnvioMidia devolve relativo e dsSendMedia remoto o posta assim', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'wac-data-'));
    vi.stubEnv('WAC_DATA_DIR', dataDir);
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response('{"ok":true}', { status: 200 }));
    const { caminhoEnvioMidia, dsSendMedia } = await import('./data-source');
    const rel = 'grupo-a/image/nao-baixado.jpg';
    const path = caminhoEnvioMidia(rel, () => false);
    expect(path).toBe(rel);
    await dsSendMedia({ jid: 'x@g.us', kind: 'image', path });
    const body = JSON.parse((fetchSpy.mock.calls[0]![1] as RequestInit).body as string);
    expect(body.path).toBe(rel);
    expect(body.dataBase64).toBeUndefined();
  });

  it('mediaPath relativo baixado localmente (remoto): caminhoEnvioMidia devolve o absoluto local', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'wac-data-'));
    vi.stubEnv('WAC_DATA_DIR', dataDir);
    const { caminhoEnvioMidia } = await import('./data-source');
    const rel = 'grupo-a/image/baixado.jpg';
    expect(caminhoEnvioMidia(rel, () => true)).toBe(join(dataDir, rel));
  });

  it('absoluto de mídia no DATA_DIR que não existe aqui (remoto): segue relativo, nunca o caminho local', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'wac-data-'));
    vi.stubEnv('WAC_DATA_DIR', dataDir);
    const { caminhoEnvioMidia } = await import('./data-source');
    expect(caminhoEnvioMidia(join(dataDir, 'grupo-a', 'video', 'v.mp4'), () => false)).toBe('grupo-a/video/v.mp4');
  });

  it('remoto: /etc/passwd, /proc/self/environ e DATA_DIR/api-tokens.json são recusados antes de qualquer upload', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'wac-data-'));
    vi.stubEnv('WAC_DATA_DIR', dataDir);
    await writeFile(join(dataDir, 'api-tokens.json'), '[]');
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const { caminhoEnvioMidia, caminhoFotoPerfil } = await import('./data-source');
    for (const p of ['/etc/passwd', '/proc/self/environ', join(dataDir, 'api-tokens.json'), `${dataDir}/grupo-a/image/../../api-tokens.json`]) {
      expect(() => caminhoEnvioMidia(p, () => true)).toThrow(/não é mídia/);
      expect(() => caminhoFotoPerfil(p)).toThrow(/não é mídia/);
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('caminhoFotoPerfil remoto manda o relativo (a nuvem resolve no DATA_DIR dela), nunca o caminho do Mac', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'wac-data-'));
    vi.stubEnv('WAC_DATA_DIR', dataDir);
    const { caminhoFotoPerfil } = await import('./data-source');
    expect(caminhoFotoPerfil(join(dataDir, 'grupo-a', 'image', 'foto.jpg'))).toBe('grupo-a/image/foto.jpg');
    expect(caminhoFotoPerfil('grupo-a/avatar.jpg')).toBe('grupo-a/avatar.jpg');
  });
});

describe('escrita LOCAL — delega à lib, sem rede', () => {
  it('dsSetAutonomo chama setAutonomo e não faz fetch', async () => {
    vi.stubEnv('WAC_CLOUD_URL', '');
    const setAutonomo = vi.fn(async () => {});
    vi.doMock('./triage', () => ({ setAutonomo }));
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const { dsSetAutonomo } = await import('./data-source');
    await dsSetAutonomo('g', true);
    expect(setAutonomo).toHaveBeenCalledWith('g', true);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe('dsGroupsConfig remoto — id tem que ser o JID real (bug do envio-por-slug)', () => {
  beforeEach(() => {
    vi.stubEnv('WAC_MCP_REMOTE', '1');
    vi.stubEnv('WAC_CLOUD_URL', 'https://nuvem.exemplo');
    vi.stubEnv('WAC_CLOUD_USER', 'u');
    vi.stubEnv('WAC_CLOUD_PASS', 'p');
  });

  it('devolve entries com id = jid @g.us (o responder usa id como destino do envio)', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify([
          { id: '120363000000000001@g.us', name: 'Teste', watch: true, tags: [] },
        ]),
        { status: 200 },
      ),
    );
    const { dsGroupsConfig } = await import('./data-source');
    const groups = await dsGroupsConfig();
    expect(groups[0].id).toBe('120363000000000001@g.us'); // jid, NUNCA o slug
    expect(groups[0].name).toBe('Teste');
    expect(fetchSpy).toHaveBeenCalledWith(
      'https://nuvem.exemplo/api/groups',
      expect.objectContaining({ headers: expect.any(Object) }),
    );
  });
});

describe('cancelamento de envio', () => {
  it('REMOTO: dsSend repassa o sinal ao fetch e devolve cancelado/enviados da rota', async () => {
    vi.stubEnv('WAC_MCP_REMOTE', '1');
    vi.stubEnv('WAC_CLOUD_URL', 'https://nuvem.exemplo');
    vi.stubEnv('WAC_CLOUD_USER', 'u');
    vi.stubEnv('WAC_CLOUD_PASS', 'p');
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(
        new Response(JSON.stringify({ ok: true, cancelado: true, enviados: 1, baloes: 3 }), { status: 200 }),
      );
    const { dsSend } = await import('./data-source');
    const ac = new AbortController();
    const r = await dsSend('x@g.us', 'oi', { humano: true }, { signal: ac.signal });
    expect(r).toEqual({ cancelado: true, enviados: 1, baloes: 3 });
    const init = fetchSpy.mock.calls[0]?.[1] as { signal: AbortSignal };
    expect(init.signal).toBeInstanceOf(AbortSignal);
    ac.abort();
    expect(init.signal.aborted).toBe(true);
  });

  it('REMOTO: dsSend repassa duração, substituição (com os balões já enviados) e descartados', async () => {
    vi.stubEnv('WAC_MCP_REMOTE', '1');
    vi.stubEnv('WAC_CLOUD_URL', 'https://nuvem.exemplo');
    vi.stubEnv('WAC_CLOUD_USER', 'u');
    vi.stubEnv('WAC_CLOUD_PASS', 'p');
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          ok: true,
          ticket: 'novo1',
          estado: 'agendado',
          previsao_s: 5,
          duracao_s: 42,
          substituiu: 'velho1',
          substituiu_enviados: 2,
          substituiu_baloes_enviados: ['bom dia', 'vi o vídeo'],
          descartados: ['bom dia'],
        }),
        { status: 202 },
      ),
    );
    const { dsSend } = await import('./data-source');
    const r = await dsSend('x@g.us', 'oi', { humano: true, baloes: ['bom dia', 'novo'] });
    expect(r).toMatchObject({
      ticket: 'novo1',
      duracao_s: 42,
      substituiu: 'velho1',
      substituiu_enviados: 2,
      substituiu_baloes_enviados: ['bom dia', 'vi o vídeo'],
      descartados: ['bom dia'],
    });
  });

  it('REMOTO: dsCancelarEnvio faz POST /api/cancelar-envio {jid}', async () => {
    vi.stubEnv('WAC_MCP_REMOTE', '1');
    vi.stubEnv('WAC_CLOUD_URL', 'https://nuvem.exemplo');
    vi.stubEnv('WAC_CLOUD_USER', 'u');
    vi.stubEnv('WAC_CLOUD_PASS', 'p');
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(JSON.stringify({ ok: true, cancelado: true }), { status: 200 }));
    const { dsCancelarEnvio } = await import('./data-source');
    expect(await dsCancelarEnvio({ jid: 'x@g.us' })).toEqual({ cancelado: true });
    expect(fetchSpy).toHaveBeenCalledWith(
      'https://nuvem.exemplo/api/cancelar-envio',
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ jid: 'x@g.us' }) }),
    );
  });

  it('LOCAL: dsCancelarEnvio bate no control server', async () => {
    vi.stubEnv('WAC_MCP_REMOTE', '');
    vi.stubEnv('WAC_CLOUD_URL', '');
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(JSON.stringify({ ok: true, cancelado: false }), { status: 200 }));
    const { dsCancelarEnvio } = await import('./data-source');
    expect(await dsCancelarEnvio({ jid: 'x@g.us' })).toEqual({ cancelado: false });
    expect(String(fetchSpy.mock.calls[0]?.[0])).toMatch(/127\.0\.0\.1:\d+\/cancelar-envio$/);
  });
});

describe('balões explícitos', () => {
  it('REMOTO: dsSend repassa baloes no body do /api/send', async () => {
    vi.stubEnv('WAC_MCP_REMOTE', '1');
    vi.stubEnv('WAC_CLOUD_URL', 'https://nuvem.exemplo');
    vi.stubEnv('WAC_CLOUD_USER', 'u');
    vi.stubEnv('WAC_CLOUD_PASS', 'p');
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(JSON.stringify({ ok: true, baloes: 2 }), { status: 200 }));
    const { dsSend } = await import('./data-source');
    await dsSend('x@g.us', 'a\n\nb', { humano: true, baloes: ['a', 'b'] });
    const init = fetchSpy.mock.calls[0]?.[1] as { body: string };
    expect(JSON.parse(init.body)).toMatchObject({ baloes: ['a', 'b'] });
  });
});

describe('ticket de entrega', () => {
  it('REMOTO: dsSend devolve o ticket do 202 e repassa urgencia/citar/aguardar', async () => {
    vi.stubEnv('WAC_MCP_REMOTE', '1');
    vi.stubEnv('WAC_CLOUD_URL', 'https://nuvem.exemplo');
    vi.stubEnv('WAC_CLOUD_USER', 'u');
    vi.stubEnv('WAC_CLOUD_PASS', 'p');
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ ok: true, ticket: 'abc', previsao_s: 42, estado: 'agendado', regime: 'ativa' }), {
        status: 202,
      }),
    );
    const { dsSend } = await import('./data-source');
    const r = await dsSend('x@g.us', 'oi', { humano: true, urgencia: 'calma', citar: 'M1', decorrido_s: 3 });
    expect(r).toEqual({ cancelado: false, ticket: 'abc', previsao_s: 42, estado: 'agendado', regime: 'ativa' });
    const body = JSON.parse((fetchSpy.mock.calls[0]?.[1] as { body: string }).body) as Record<string, unknown>;
    expect(body).toMatchObject({ urgencia: 'calma', citar: 'M1', decorrido_s: 3 });
  });

  it('REMOTO: dsStatusEntrega consulta /api/entregas por ticket; 404 vira null', async () => {
    vi.stubEnv('WAC_MCP_REMOTE', '1');
    vi.stubEnv('WAC_CLOUD_URL', 'https://nuvem.exemplo');
    vi.stubEnv('WAC_CLOUD_USER', 'u');
    vi.stubEnv('WAC_CLOUD_PASS', 'p');
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true, entrega: { ticket: 'abc', estado: 'entregue' } }), { status: 200 }),
      )
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: 'ticket não encontrado' }), { status: 404 }));
    const { dsStatusEntrega } = await import('./data-source');
    expect(await dsStatusEntrega({ ticket: 'abc' })).toMatchObject({ ticket: 'abc', estado: 'entregue' });
    expect(String(fetchSpy.mock.calls[0]?.[0])).toBe('https://nuvem.exemplo/api/entregas?ticket=abc');
    expect(await dsStatusEntrega({ ticket: 'nope' })).toBeNull();
  });

  it('LOCAL: dsStatusEntrega por jid bate no control server', async () => {
    vi.stubEnv('WAC_MCP_REMOTE', '');
    vi.stubEnv('WAC_CLOUD_URL', '');
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(JSON.stringify({ ok: true, entrega: null }), { status: 200 }));
    const { dsStatusEntrega } = await import('./data-source');
    expect(await dsStatusEntrega({ jid: 'x@g.us' })).toBeNull();
    expect(String(fetchSpy.mock.calls[0]?.[0])).toMatch(/127\.0\.0\.1:\d+\/entregas\?jid=x%40g\.us$/);
  });
});

describe('agenda (só na nuvem)', () => {
  it('modo local recusa sem tocar a rede', async () => {
    vi.stubEnv('WAC_CLOUD_URL', '');
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const { dsAgendaEventos } = await import('./data-source');
    await expect(dsAgendaEventos('2026-10-05', '2026-10-12')).rejects.toThrow('a agenda mora na nuvem');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  describe('modo remoto', () => {
    beforeEach(() => {
      vi.stubEnv('WAC_MCP_REMOTE', '1');
      vi.stubEnv('WAC_CLOUD_URL', 'https://nuvem.exemplo');
      vi.stubEnv('WAC_CLOUD_USER', 'u');
      vi.stubEnv('WAC_CLOUD_PASS', 'p');
    });

    it('eventos: GET com janela e agendas na query', async () => {
      const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json([{ id: 'c' }]));
      const { dsAgendaEventos } = await import('./data-source');
      expect(await dsAgendaEventos('2026-10-05', '2026-10-12', ['eu@exemplo.com'])).toEqual([{ id: 'c' }]);
      const [url, init] = f.mock.calls[0]!;
      expect(String(url)).toBe(
        'https://nuvem.exemplo/api/agenda/eventos?de=2026-10-05&ate=2026-10-12&agendas=eu%40exemplo.com',
      );
      expect(init?.method).toBe('GET');
    });

    it('apagar: DELETE com id de agenda codificado', async () => {
      const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ ok: true }));
      const { dsAgendaApagar } = await import('./data-source');
      await dsAgendaApagar('pt.brazilian#holiday@group.v.calendar.google.com', 'e1');
      const [url, init] = f.mock.calls[0]!;
      expect(String(url)).toBe(
        'https://nuvem.exemplo/api/agenda/eventos?agenda=pt.brazilian%23holiday%40group.v.calendar.google.com&id=e1',
      );
      expect(init?.method).toBe('DELETE');
    });

    it('editar: PATCH com agenda e id no corpo', async () => {
      const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ evento: { id: 'c' } }));
      const { dsAgendaEditar } = await import('./data-source');
      expect(await dsAgendaEditar('eu@exemplo.com', 'c', { titulo: 'Nova' })).toEqual({ id: 'c' });
      const init = f.mock.calls[0]![1]!;
      expect([init.method, JSON.parse(String(init.body))]).toEqual([
        'PATCH',
        { titulo: 'Nova', agenda: 'eu@exemplo.com', id: 'c' },
      ]);
    });

    it('desconectado chega com a mensagem da rota', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        Response.json({ error: 'agenda desconectada, reconecte em /agenda', codigo: 'desconectado' }, { status: 409 }),
      );
      const { dsAgendaCriar } = await import('./data-source');
      await expect(dsAgendaCriar({ titulo: 'x', inicio: '2026-10-08T14:00' })).rejects.toThrow('reconecte em /agenda');
    });
  });
});

describe('resolverChaveDoGrupo (multi-linha)', () => {
  const registro = {
    versao: 1 as const,
    linhas: [
      { id: 'principal', rotulo: 'Principal', cor: 'accent', ultimos4: '', controlPort: 4310, dataDir: '.', authDir: '../auth', groupsConfig: '../groups.config.json', padrao: true, ativa: true },
      { id: 'oficina', rotulo: 'Oficina', cor: 'warn', ultimos4: '', controlPort: 4311, dataDir: 'linhas/oficina', authDir: '../auth/oficina', groupsConfig: '../groups-oficina.config.json', padrao: false, ativa: true },
    ],
  };
  const deCadaLinha = [
    { linha: 'principal', grupos: [{ id: '111@g.us', name: 'Grupo A', slug: 'grupo-a' }], slugs: ['dm-5511', 'grupo-a'] },
    { linha: 'oficina', grupos: [{ id: '222@g.us', name: 'Grupo B', slug: 'grupo-b' }], slugs: ['dm-5511', 'grupo-b'] },
  ];

  it('chave composta conhecida volta normalizada; nome único resolve para a linha dele', async () => {
    const { resolverChaveDoGrupo } = await import('./data-source');
    expect(resolverChaveDoGrupo('oficina--dm-5511', deCadaLinha, registro)).toBe('oficina--dm-5511');
    expect(resolverChaveDoGrupo('Grupo B', deCadaLinha, registro)).toBe('oficina--grupo-b');
    expect(resolverChaveDoGrupo('111@g.us', deCadaLinha, registro)).toBe('grupo-a');
  });

  it('slug que existe nas duas linhas é ambíguo: erro listando as chaves, nunca chute', async () => {
    const { resolverChaveDoGrupo } = await import('./data-source');
    expect(() => resolverChaveDoGrupo('dm-5511', deCadaLinha, registro)).toThrow(/dm-5511.*oficina--dm-5511|oficina--dm-5511.*dm-5511/);
    expect(() => resolverChaveDoGrupo('dm-5511', deCadaLinha, registro)).toThrow(/mais de uma linha/);
  });

  it('com uma linha só, o comportamento é o legado', async () => {
    const { resolverChaveDoGrupo } = await import('./data-source');
    expect(resolverChaveDoGrupo('dm-5511', [deCadaLinha[0]], registro)).toBe('dm-5511');
    expect(resolverChaveDoGrupo('Nome Novo', [{ linha: 'principal', grupos: [{ id: '1@g.us', name: 'Nome Novo' }], slugs: [] }], registro)).toBe('nome-novo');
  });
});

describe('dsLinhas (multi-linha)', () => {
  it('local sem registro devolve a principal sintetizada', async () => {
    const { mkdtemp } = await import('node:fs/promises');
    const dir = await mkdtemp(join(tmpdir(), 'ds-linhas-'));
    vi.stubEnv('WAC_DATA_DIR', join(dir, 'data'));
    const { dsLinhas } = await import('./data-source');
    const reg = await dsLinhas();
    expect(reg.linhas.map((l) => l.id)).toEqual(['principal']);
  });

  it('local com registro devolve as linhas do arquivo', async () => {
    const { mkdir, mkdtemp, writeFile } = await import('node:fs/promises');
    const dir = await mkdtemp(join(tmpdir(), 'ds-linhas-'));
    const data = join(dir, 'data');
    await mkdir(data, { recursive: true });
    await writeFile(join(data, '.linhas.json'), JSON.stringify({
      versao: 1,
      linhas: [
        { id: 'principal', rotulo: 'Principal', cor: 'accent', ultimos4: '', controlPort: 4310, dataDir: '.', authDir: '../auth', groupsConfig: '../groups.config.json', padrao: true, ativa: true },
        { id: 'oficina', rotulo: 'Oficina', cor: 'warn', ultimos4: '', controlPort: 4311, dataDir: 'linhas/oficina', authDir: '../auth/oficina', groupsConfig: '../groups-oficina.config.json', padrao: false, ativa: true },
      ],
    }));
    vi.stubEnv('WAC_DATA_DIR', data);
    const { dsLinhas } = await import('./data-source');
    const reg = await dsLinhas();
    expect(reg.linhas.map((l) => l.id)).toEqual(['principal', 'oficina']);
  });
});

describe('caminhos de mídia do MCP em modo LOCAL — allowlist de mídia de chat', () => {
  beforeEach(() => {
    vi.stubEnv('WAC_MCP_REMOTE', '0');
    vi.stubEnv('WAC_CLOUD_URL', '');
  });

  it('mediaPath relativo: devolve o absoluto no DATA_DIR, sem checar existência', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'wac-data-'));
    vi.stubEnv('WAC_DATA_DIR', dataDir);
    const { caminhoEnvioMidia, caminhoFotoPerfil } = await import('./data-source');
    const rel = 'grupo-a/image/nao-baixado.jpg';
    expect(caminhoEnvioMidia(rel, () => false)).toBe(join(dataDir, rel));
    expect(caminhoFotoPerfil(rel)).toBe(join(dataDir, rel));
  });

  it('absoluto de mídia dentro do DATA_DIR passa', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'wac-data-'));
    vi.stubEnv('WAC_DATA_DIR', dataDir);
    const { caminhoEnvioMidia, caminhoFotoPerfil } = await import('./data-source');
    const abs = join(dataDir, 'grupo-a', 'image', 'foto.png');
    expect(caminhoEnvioMidia(abs, () => false)).toBe(abs);
    expect(caminhoFotoPerfil(abs)).toBe(abs);
  });

  it('recusa absoluto fora do DATA_DIR, api-tokens.json, traversal, dotfile e UNC', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'wac-data-'));
    vi.stubEnv('WAC_DATA_DIR', dataDir);
    const { caminhoEnvioMidia, caminhoFotoPerfil } = await import('./data-source');
    const ruins = [
      '/etc/passwd',
      '/proc/self/environ',
      '/home/me/foto.png',
      join(dataDir, 'api-tokens.json'),
      `${dataDir}/grupo-a/image/../../api-tokens.json`,
      '../fora.jpg',
      'grupo-a/image/../../../etc/passwd',
      join(dataDir, '.ia', 'image', 'x.jpg'),
      '\\\\servidor\\compartilhado\\foto.png',
    ];
    for (const p of ruins) {
      expect(() => caminhoEnvioMidia(p, () => true), p).toThrow(/não é mídia/);
      expect(() => caminhoFotoPerfil(p), p).toThrow(/não é mídia/);
    }
  });
});

describe('timeout nas chamadas locais ao control server e teto de mídia', () => {
  it('dsSend local usa AbortSignal com timeout (não deixa a chamada sem prazo)', async () => {
    vi.stubEnv('WAC_MCP_REMOTE', '');
    vi.stubEnv('WAC_CLOUD_URL', '');
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response('{"ok":true,"jid":"x@g.us"}', { status: 200 }));
    const { dsSend } = await import('./data-source');
    await dsSend('x@g.us', 'oi', { slug: 'grupo-a' });
    const [url, init] = fetchSpy.mock.calls[0]!;
    expect(String(url)).toContain('/send');
    expect((init as RequestInit).signal).toBeInstanceOf(AbortSignal);
    const body = JSON.parse((init as RequestInit).body as string) as Record<string, unknown>;
    expect(body).toMatchObject({ jid: 'x@g.us', text: 'oi', slug: 'grupo-a' });
  });

  it('dsSend local propaga erro claro quando o timeout dispara', async () => {
    vi.stubEnv('WAC_MCP_REMOTE', '');
    vi.stubEnv('WAC_CLOUD_URL', '');
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(Object.assign(new Error('timed out'), { name: 'TimeoutError' }));
    vi.spyOn(AbortSignal, 'timeout');
    const { dsSend } = await import('./data-source');
    await expect(dsSend('x@g.us', 'oi')).rejects.toBeInstanceOf(Error);
  });

  it('validarTamanhoMidia recusa arquivo acima do teto antes do upload', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'wac-teto-'));
    const grande = join(dir, 'grande.bin');
    const pequeno = join(dir, 'pequeno.bin');
    await writeFile(grande, Buffer.alloc(128));
    await writeFile(pequeno, Buffer.alloc(16));
    const { validarTamanhoMidia } = await import('./data-source');
    expect(() => validarTamanhoMidia(grande, 64)).toThrow(/maior que o teto/);
    expect(() => validarTamanhoMidia(pequeno, 64)).not.toThrow();
    // Caminho inexistente local (remoto resolve no DATA_DIR da nuvem) não recusa.
    expect(() => validarTamanhoMidia(join(dir, 'nao-existe.bin'), 64)).not.toThrow();
  });
});

describe('dsSendMedia LOCAL — timeout proporcional e aviso contra duplicata', () => {
  beforeEach(() => {
    vi.stubEnv('WAC_MCP_REMOTE', '');
    vi.stubEnv('WAC_CLOUD_URL', '');
  });

  it('timeoutEnvioMidiaMs cresce com o tamanho do arquivo e respeita o teto de 5min', async () => {
    const { mkdtemp: md, writeFile: wf, truncate } = await import('node:fs/promises');
    const dir = await md(join(tmpdir(), 'wac-timeout-'));
    const pequeno = join(dir, 'a.bin');
    await wf(pequeno, Buffer.alloc(1024 * 1024));
    const grande = join(dir, 'grande.bin');
    await wf(grande, '');
    await truncate(grande, 400 * 1024 * 1024);
    const { timeoutEnvioMidiaMs } = await import('./data-source');
    expect(timeoutEnvioMidiaMs(undefined)).toBe(30_000);
    expect(timeoutEnvioMidiaMs('/nao/existe/aqui.bin')).toBe(30_000);
    expect(timeoutEnvioMidiaMs(pequeno)).toBe(31_000);
    expect(timeoutEnvioMidiaMs(grande)).toBe(5 * 60_000);
  });

  it('timeout no envio local avisa que a entrega pode estar em andamento (não reenviar às cegas)', async () => {
    const erroTimeout = Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' });
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(erroTimeout);
    const { dsSendMedia } = await import('./data-source');
    await expect(
      dsSendMedia({ jid: 'x@g.us', kind: 'video', path: '/nao/existe/video.mp4' }),
    ).rejects.toThrow(/pode estar em andamento/);
  });
});
