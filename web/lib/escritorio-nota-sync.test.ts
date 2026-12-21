import { describe, expect, it } from 'vitest';
import { sincronizarNota } from '@/app/(painel)/escritorio/components/PainelClienteEscritorio';

describe('sincronizarNota', () => {
  it('preserva a digitação quando o servidor reenvia a mesma base', () => {
    expect(sincronizarNota('rascunho em edição', 'nota antiga', 'nota antiga', false).nota).toBe(
      'rascunho em edição',
    );
  });

  it('adota a nota do servidor quando o operador não alterou nada', () => {
    expect(sincronizarNota('nota antiga', 'nota antiga', 'nota nova', false).nota).toBe('nota nova');
  });

  it('troca de cliente sempre assume a nota do cliente novo', () => {
    expect(sincronizarNota('rascunho', 'nota antiga', 'nota do outro', true).nota).toBe('nota do outro');
  });
});
