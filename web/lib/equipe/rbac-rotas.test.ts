import { describe, expect, it } from 'vitest';
import { validarUrlExterna } from '../webhooks';
import { atualizarPresencaInterna, limparPresencaInterna } from './presenca-interna';

describe('validarUrlExterna anti-SSRF', () => {
  it('aceita https pública e bloqueia localhost, RFC1918, metadata e IPv6 privado', () => {
    expect(validarUrlExterna('https://fcm.googleapis.com/fcm/send/abc', { apenasHttps: true })).toBe(
      'https://fcm.googleapis.com/fcm/send/abc',
    );
    expect(() => validarUrlExterna('http://fcm.googleapis.com/x', { apenasHttps: true })).toThrow(/https/);
    for (const ruim of [
      'https://localhost/push',
      'https://127.0.0.1/push',
      'https://10.0.0.1/push',
      'https://172.16.0.1/push',
      'https://192.168.1.1/push',
      'https://169.254.169.254/latest/meta-data',
      'https://[::1]/push',
      'https://[::ffff:127.0.0.1]/push',
      'https://[fd00::1]/push',
      'https://[fe80::1]/push',
    ]) {
      expect(() => validarUrlExterna(ruim, { apenasHttps: true })).toThrow();
    }
  });
});

describe('presenca-interna TTL global', () => {
  it('limpa salas expiradas mesmo sem novas visitas naquela sala', () => {
    limparPresencaInterna();
    expect(atualizarPresencaInterna('chat-1', { login: 'ana', nome: 'Ana' }, 'vendo', 1_000)).toEqual([]);
    // 20s depois em outro chat: varredura global expira chat-1 e retorna []
    expect(atualizarPresencaInterna('chat-2', { login: 'bia', nome: 'Bia' }, 'vendo', 21_000)).toEqual([]);
    // Quando outro usuário entra em chat-1 no mesmo instante, ana já foi expirada
    expect(atualizarPresencaInterna('chat-1', { login: 'carlos', nome: 'Carlos' }, 'vendo', 21_001)).toEqual([]);
  });
});
