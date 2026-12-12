import { describe, expect, it } from 'vitest';
import { ErroAtribuicao, erroDaRespostaAtribuicao, mensagemDeErro } from './erro-atribuicao';

describe('erroDaRespostaAtribuicao', () => {
  it('resposta ok devolve null', () => {
    expect(erroDaRespostaAtribuicao(200, { ok: true, atribuicao: {} })).toBeNull();
  });

  it('409 preserva a mensagem do servidor ("já está com Fulano") e o status', () => {
    const erro = erroDaRespostaAtribuicao(409, { ok: false, aplicou: false, error: 'Esta conversa já está com Bia Souza.' });
    expect(erro).toBeInstanceOf(ErroAtribuicao);
    expect(erro?.message).toBe('Esta conversa já está com Bia Souza.');
    expect(erro?.status).toBe(409);
  });

  it('409 sem mensagem do servidor ganha texto de conversa ocupada', () => {
    expect(erroDaRespostaAtribuicao(409, { ok: false })?.message).toMatch(/já está/);
  });

  it('erro sem mensagem aproveitável cai no texto padrão de salvar', () => {
    expect(erroDaRespostaAtribuicao(500, {})?.message).toBe('Não foi possível salvar. Tente de novo.');
    expect(erroDaRespostaAtribuicao(500, null)?.message).toMatch(/Não foi possível salvar/);
    expect(erroDaRespostaAtribuicao(200, { ok: false, error: 'departamento inválido' })?.message).toBe('departamento inválido');
  });
});

describe('mensagemDeErro', () => {
  it('usa a mensagem do erro quando ela existe', () => {
    expect(mensagemDeErro(new ErroAtribuicao('Esta conversa já está com Bia Souza.', 409), 'outro')).toBe('Esta conversa já está com Bia Souza.');
    expect(mensagemDeErro(new Error(''), 'reserva')).toBe('reserva');
  });

  it('sem erro legível, devolve o reserva de quem chamou', () => {
    expect(mensagemDeErro(null, 'reserva')).toBe('reserva');
    expect(mensagemDeErro('texto solto', 'reserva')).toBe('reserva');
  });
});
