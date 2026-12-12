import { describe, expect, it } from 'vitest';
import { notaModoLocal } from './modo-local';

describe('notaModoLocal', () => {
  it('modo local com pasta vazia devolve a dica com o DATA_DIR e as variáveis da nuvem', () => {
    const nota = notaModoLocal({ nuvemConfigurada: false, chats: 0, dataDir: '/dados/wac' });
    expect(nota).toMatch(/modo local, lendo \/dados\/wac/);
    expect(nota).toMatch(/WAC_CLOUD_URL, WAC_CLOUD_USER e WAC_CLOUD_PASS/);
    expect(nota).toMatch(/README/);
  });

  it('sem painel configurado mas com chats, não há dica', () => {
    expect(notaModoLocal({ nuvemConfigurada: false, chats: 3, dataDir: '/dados/wac' })).toBeNull();
  });

  it('com painel configurado, não há dica mesmo sem chats', () => {
    expect(notaModoLocal({ nuvemConfigurada: true, chats: 0, dataDir: '/dados/wac' })).toBeNull();
  });
});
