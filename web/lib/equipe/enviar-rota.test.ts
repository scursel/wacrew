import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./acesso', async () => {
  const actual = await vi.importActual<typeof import('./acesso')>('./acesso');
  return {
    ...actual,
    atendenteDoPedido: vi.fn(),
    exigirChat: vi.fn(),
    irmaosLiberados: vi.fn(async () => ['dm-1']),
  };
});
vi.mock('./assinatura', () => ({
  assinar: (t: string) => t,
  deveAssinar: vi.fn(async () => false),
  nomeDeQuemEnvia: vi.fn(async () => 'Ana'),
}));
vi.mock('./destino', () => ({ destinoDaChave: vi.fn(async () => '5511999999999@s.whatsapp.net') }));
vi.mock('./envio', () => ({
  motivoDeRecusa: vi.fn(() => null),
  recentesDaConta: vi.fn(() => []),
  registrosDaConversa: vi.fn(async () => []),
}));
vi.mock('./quem', () => ({
  registrarResposta: vi.fn(async () => {}),
  quemAtendeDoPedido: vi.fn(async () => ({ papel: 'atendente', id: 'ana', nome: 'Ana' })),
}));
vi.mock('./identidade', () => ({ slugsExistentes: vi.fn(async () => new Set(['dm-1'])) }));
vi.mock('./usuarios', () => ({ lerUsuarios: vi.fn(async () => []) }));
vi.mock('../notas-internas', () => ({
  adicionarNotaInterna: vi.fn(async (_slug, nota) => ({ ...nota, mencoes: [] })),
}));
vi.mock('../data', () => ({ readGroupRecords: vi.fn(async () => []) }));
vi.mock('../paths', async () => {
  const actual = await vi.importActual<typeof import('../paths')>('../paths');
  return {
    ...actual,
    urlDeControleDoPedido: vi.fn(() => 'http://127.0.0.1:9999'),
    slugPuroDoPedido: vi.fn((s: string) => s),
  };
});

import { POST } from '../../app/api/atendimento/enviar/route';
import { POST as enviarMidia } from '../../app/api/atendimento/enviar-midia/route';
import { POST as salvarNota } from '../../app/api/atendimento/notas-internas/route';
import { adicionarNotaInterna } from '../notas-internas';
import { atendenteDoPedido, exigirChat } from './acesso';
import { registrarResposta } from './quem';
import { motivoDeRecusa } from './envio';

const ana = {
  login: 'ana', nome: 'Ana', senha: 'h', ativo: true, versao: 7,
  chats: [], criadoEm: '', ultimoAcesso: null,
};

const post = (body: unknown) =>
  new Request('http://localhost/api/atendimento/enviar', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(atendenteDoPedido).mockResolvedValue({ usuario: ana, chats: new Set(['dm-1']) } as never);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('rota atendimento/enviar — identidade da conta e respostas incertas', () => {
  it('nota de outra aba só pode ser registrada pela mesma conta e versão', async () => {
    const nota = { slug: 'dm-1', texto: 'Nota da Ana' };
    const antiga = await salvarNota(post(nota));
    expect(antiga.status).toBe(409);
    expect((await antiga.json()).error).toMatch(/identificar a conta/i);
    expect((await salvarNota(post({ ...nota, slug: 'outro', contaEsperada: 'bia@7' }))).status).toBe(409);
    for (const contaEsperada of ['bia@7', 'ana@6', '@dono:operador']) {
      expect((await salvarNota(post({ ...nota, contaEsperada }))).status).toBe(409);
    }
    expect(exigirChat).not.toHaveBeenCalled();
    expect(adicionarNotaInterna).not.toHaveBeenCalled();
    const resposta = await salvarNota(post({ ...nota, contaEsperada: 'ana@7' }));
    expect(resposta.status).toBe(200);
    expect(exigirChat).toHaveBeenCalledTimes(1);
    expect((await resposta.json()).nota.autor).toBe('ana');
  });

  it('reconcilia a atribuição de texto e mídia já entregues usando o registro idempotente', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ ok: true, duplicado: true })));
    const form = new FormData();
    form.set('slug', 'dm-1');
    form.set('kind', 'document');
    form.set('file', new File(['abc'], 'arquivo.txt'));
    form.set('idempotencia', 'tentativa-2');
    const texto = await POST(post({ slug: 'dm-1', texto: 'oi', idempotencia: 'tentativa-1' }));
    const midia = await enviarMidia(new Request('http://localhost', { method: 'POST', body: form }));
    for (const res of [texto, midia]) {
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ ok: true, duplicado: true });
    }
    expect(registrarResposta).toHaveBeenCalledTimes(2);
    expect(registrarResposta).toHaveBeenCalledWith('dm-1', 'ana', expect.objectContaining({ duplicado: true }));
  });

  it('confere o recibo antes do bloqueio por repetição, sem enviar de novo nem aceitar um 200 genérico', async () => {
    const consulta = vi.fn(async (_url: string, _init: RequestInit) =>
      Response.json({ ok: true, duplicado: true, iniciadoEm: 123 }));
    vi.stubGlobal('fetch', consulta);
    const texto = { slug: 'dm-1', texto: 'Oi', idempotencia: 'texto' };
    const form = new FormData();
    form.set('slug', 'dm-1');
    form.set('kind', 'document');
    form.set('file', new File(['teste'], 'teste.txt'));
    form.set('caption', 'Oi');
    form.set('idempotencia', 'arquivo');
    vi.mocked(motivoDeRecusa).mockReturnValueOnce('repetido').mockReturnValueOnce('repetido').mockReturnValueOnce('repetido');
    expect(await (await POST(post(texto))).json()).toEqual({ ok: true, duplicado: true });
    const midia = await enviarMidia(new Request('http://localhost/api/atendimento/enviar-midia', { method: 'POST', body: form }));
    expect(await midia.json()).toEqual({ ok: true, duplicado: true });
    consulta.mockResolvedValueOnce(Response.json({ ok: true }));
    expect((await POST(post(texto))).status).toBe(422);
    expect(consulta.mock.calls.map(([url]) => new URL(url).pathname)).toEqual(Array(3).fill('/confirmar-envio'));
    expect(consulta.mock.calls.map(([, init]) => JSON.parse(String(init.body)).rota)).toEqual(['/send', '/send-media', '/send']);
    expect(registrarResposta).toHaveBeenCalledTimes(2);
  });

  it('contaEsperada divergente da sessão → 409 e nenhum envio ao coletor', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const res = await POST(post({ slug: 'dm-1', texto: 'oi', contaEsperada: 'bia@3' }));
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: string }).error).toContain('trocou de conta');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('contaEsperada igual à sessão envia e repassa a chave de idempotência ao coletor', async () => {
    const fetchSpy = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));
    vi.stubGlobal('fetch', fetchSpy);
    const res = await POST(post({ slug: 'dm-1', texto: 'oi', contaEsperada: 'ana@7', idempotencia: 'fail-9' }));
    expect(res.status).toBe(200);
    const [, init] = fetchSpy.mock.calls[0] as unknown as [string, RequestInit];
    const enviado = JSON.parse(String(init.body)) as Record<string, unknown>;
    expect(enviado.idempotencia).toBe('fail-9');
    expect(enviado.usuario).toBe('ana');
  });

  it('sem contaEsperada (cliente antigo) segue enviando', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 })));
    const res = await POST(post({ slug: 'dm-1', texto: 'oi' }));
    expect(res.status).toBe(200);
  });

  it.each([{ error: 'Timeout' }, { ok: true, error: 'Timeout' }])('200 com erro do coletor vira 502 pedindo para conferir (%j)', async (body) => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json(body)));
    const res = await POST(post({ slug: 'dm-1', texto: 'oi' }));
    expect(res.status).toBe(502);
    expect(((await res.json()) as { error: string }).error).toContain('Confira a conversa');
  });

  it('HTML 504 vira 502 incerto; ECONNREFUSED afirma que não saiu; reset no meio pede para conferir', async () => {
    const fetchSpy = vi
      .fn()
      .mockResolvedValueOnce(new Response('<html>504 Gateway</html>', { status: 504 }))
      .mockRejectedValueOnce(new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } }))
      .mockRejectedValueOnce(new TypeError('fetch failed', { cause: { code: 'ECONNRESET' } }));
    vi.stubGlobal('fetch', fetchSpy);
    const r1 = await POST(post({ slug: 'dm-1', texto: 'oi' }));
    expect(r1.status).toBe(502);
    expect(((await r1.json()) as { error: string }).error).toContain('Confira a conversa');
    const r2 = await POST(post({ slug: 'dm-1', texto: 'oi' }));
    expect(r2.status).toBe(502);
    expect(((await r2.json()) as { error: string }).error).toContain('não saiu');
    const r3 = await POST(post({ slug: 'dm-1', texto: 'oi' }));
    expect(r3.status).toBe(502);
    expect(((await r3.json()) as { error: string }).error).toContain('Confira a conversa');
  });

  it('recusa comprovada do coletor (4xx com erro em JSON) passa com o status e o texto', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ error: 'mensagem repetida' }), { status: 400 })),
    );
    const res = await POST(post({ slug: 'dm-1', texto: 'oi' }));
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe('mensagem repetida');
  });

  it('5xx com JSON não repassa o erro cru: vira 502 incerto', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ error: 'Timeout' }), { status: 500 })),
    );
    const res = await POST(post({ slug: 'dm-1', texto: 'oi' }));
    expect(res.status).toBe(502);
    expect(((await res.json()) as { error: string }).error).toContain('Confira a conversa');
  });
});
