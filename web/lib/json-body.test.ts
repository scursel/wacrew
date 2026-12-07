import { describe, expect, it } from 'vitest';

import { parseJsonObjectBody, validateAgentSeenUpdates } from './json-body';

function corpoJson(conteudo: string) {
  return new Request('http://localhost/api', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: conteudo,
  });
}

describe('parseJsonObjectBody', () => {
  it('aceita um objeto JSON válido', async () => {
    const resultado = await parseJsonObjectBody(corpoJson('{"name":"Ana"}'));
    expect(resultado).toEqual({ ok: true, body: { name: 'Ana' } });
  });

  it('rejeita JSON inválido', async () => {
    const resultado = await parseJsonObjectBody(corpoJson('{inválido'));
    expect(resultado).toEqual({ ok: false, error: 'JSON inválido' });
  });

  it('rejeita corpo que não é um objeto', async () => {
    for (const corpo of ['"texto"', '[1, 2]', 'null', '42']) {
      const resultado = await parseJsonObjectBody(corpoJson(corpo));
      expect(resultado).toEqual({ ok: false, error: 'corpo deve ser um objeto' });
    }
  });
});

describe('validateAgentSeenUpdates', () => {
  it('aceita updates ausente como vazio', () => {
    expect(validateAgentSeenUpdates({})).toEqual({ ok: true, updates: {} });
  });

  it('aceita updates com valores string', () => {
    expect(validateAgentSeenUpdates({ updates: { a: '123', b: '456' } })).toEqual({
      ok: true,
      updates: { a: '123', b: '456' },
    });
  });

  it('rejeita updates que não é um objeto', () => {
    expect(validateAgentSeenUpdates({ updates: 'nao-objeto' })).toEqual({
      ok: false,
      error: 'updates deve ser um objeto',
    });
  });

  it('rejeita valor não-string em updates', () => {
    expect(validateAgentSeenUpdates({ updates: { a: '123', b: 42 } })).toEqual({
      ok: false,
      error: 'updates deve conter apenas strings',
    });
  });
});
