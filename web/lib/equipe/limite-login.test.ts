import { describe, expect, it } from 'vitest';
import {
  type EstadoLimites,
  LIMITE_CODIGO,
  LIMITE_SENHA,
  MAX_CHAVES,
  chaveDe,
  estadoDosLimites,
  ipDoPedido,
  regrasDaSenha,
  regrasDoCodigo,
  reservar,
  sucessoNaSenha,
} from './limite-login';

const T0 = 1_800_000_000_000;
const MIN = 60_000;

describe('reservar (janela deslizante)', () => {
  const regra = { chave: 'k', max: 3, janelaMs: 10 * MIN };

  it('deixa passar até o teto e recusa a seguinte com a espera até a vaga abrir', () => {
    let estado: EstadoLimites = {};
    for (let i = 0; i < 3; i++) {
      const r = reservar(estado, [regra], T0 + i * MIN);
      expect(r.ok).toBe(true);
      estado = r.estado;
    }
    const r = reservar(estado, [regra], T0 + 3 * MIN);
    expect(r).toMatchObject({ ok: false, esperaMs: 7 * MIN });
    // Recusada não conta: a espera não cresce com insistência.
    expect(r.estado.k).toHaveLength(3);
  });

  it('a janela desliza: a tentativa mais velha sai e libera uma vaga', () => {
    let estado: EstadoLimites = {};
    for (let i = 0; i < 3; i++) estado = reservar(estado, [regra], T0 + i * MIN).estado;
    expect(reservar(estado, [regra], T0 + 10 * MIN - 1).ok).toBe(false);
    expect(reservar(estado, [regra], T0 + 10 * MIN).ok).toBe(true);
  });

  it('qualquer regra estourada recusa, e nenhuma conta a tentativa recusada', () => {
    const outra = { chave: 'j', max: 1, janelaMs: 10 * MIN };
    const a = reservar({}, [regra, outra], T0);
    expect(a.ok).toBe(true);
    const b = reservar(a.estado, [regra, outra], T0 + MIN);
    expect(b.ok).toBe(false);
    expect(b.estado.k).toEqual([T0]);
  });
});

describe('regras do login por senha', () => {
  it('conta por login+IP, por IP e por login (o login ignora maiúsculas e espaços)', () => {
    const r = regrasDaSenha(' Ana ', '203.0.113.9');
    expect(r).toHaveLength(3);
    expect(r.map((x) => x.max)).toEqual([LIMITE_SENHA.porLoginIp, LIMITE_SENHA.porIp, LIMITE_SENHA.porLogin]);
    expect(regrasDaSenha('ana', '203.0.113.9').map((x) => x.chave)).toEqual(r.map((x) => x.chave));
  });

  it('não grava login nem IP em claro no estado', () => {
    const estado = reservar({}, regrasDaSenha('ana.secreta', '203.0.113.9'), T0).estado;
    const texto = JSON.stringify(estado);
    expect(texto).not.toContain('ana.secreta');
    expect(texto).not.toContain('203.0.113.9');
  });

  it('sucesso zera login+IP e login, mas não o IP (conta própria não limpa ataque a outra)', () => {
    const regras = regrasDaSenha('ana', '203.0.113.9');
    let estado: EstadoLimites = {};
    for (let i = 0; i < 4; i++) estado = reservar(estado, regras, T0 + i).estado;
    const [loginIp, ip, login] = regras.map((x) => x.chave);
    const depois = sucessoNaSenha(estado, 'ana', '203.0.113.9', T0 + 3);
    expect(depois[loginIp!]).toBeUndefined();
    expect(depois[login!]).toBeUndefined();
    // As três falhas de antes continuam no IP; só a tentativa que acertou sai.
    expect(depois[ip!]).toEqual([T0, T0 + 1, T0 + 2]);
  });

  it(`login+IP bloqueia na ${LIMITE_SENHA.porLoginIp + 1}ª tentativa`, () => {
    const regras = regrasDaSenha('dono', '198.51.100.1');
    let estado: EstadoLimites = {};
    for (let i = 0; i < LIMITE_SENHA.porLoginIp; i++) {
      const r = reservar(estado, regras, T0 + i);
      expect(r.ok).toBe(true);
      estado = r.estado;
    }
    const r = reservar(estado, regras, T0 + 10);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.esperaMs).toBe(LIMITE_SENHA.janelaMs - 10);
  });
});

describe('regras do código por e-mail', () => {
  it('limita por IP e no total, sem olhar o e-mail', () => {
    const r = regrasDoCodigo('203.0.113.9');
    expect(r.map((x) => x.max)).toEqual([LIMITE_CODIGO.porIp, LIMITE_CODIGO.global]);
    expect(regrasDoCodigo('198.51.100.1')[1]!.chave).toBe(r[1]!.chave);
    expect(regrasDoCodigo('198.51.100.1')[0]!.chave).not.toBe(r[0]!.chave);
  });
});

describe('ipDoPedido', () => {
  const h = (o: Record<string, string>) => new Headers(o);
  it('usa o último salto do x-forwarded-for (o que o proxy de borda anexou)', () => {
    expect(ipDoPedido(h({ 'x-forwarded-for': '1.1.1.1, 203.0.113.9' }))).toBe('203.0.113.9');
    expect(ipDoPedido(h({ 'x-forwarded-for': '203.0.113.9' }))).toBe('203.0.113.9');
  });
  it('cai no x-real-ip e, sem nada, num balde comum', () => {
    expect(ipDoPedido(h({ 'x-real-ip': '198.51.100.1' }))).toBe('198.51.100.1');
    expect(ipDoPedido(h({}))).toBe('desconhecido');
  });
  it('corta valor absurdo', () => {
    expect(ipDoPedido(h({ 'x-forwarded-for': 'a'.repeat(500) })).length).toBeLessThanOrEqual(64);
  });
});

describe('estadoDosLimites', () => {
  it('descarta lixo do arquivo', () => {
    expect(estadoDosLimites(null)).toEqual({});
    expect(estadoDosLimites([1, 2])).toEqual({});
    expect(estadoDosLimites({ a: [1, 2], b: 'x', c: [1, 'x'], d: [Number.NaN] })).toEqual({ a: [1, 2] });
  });

  it('chaves com nome de protótipo não confundem o estado', () => {
    const r = reservar({}, [{ chave: '__proto__', max: 1, janelaMs: MIN }], T0);
    expect(r.ok).toBe(true);
    expect(Object.hasOwn(r.estado, '__proto__')).toBe(true);
  });

  it(`o estado não passa de ${MAX_CHAVES} chaves (IPs forjados não incham o arquivo)`, () => {
    let estado: EstadoLimites = {};
    for (let i = 0; i < MAX_CHAVES + 50; i++) estado[chaveDe('ip', String(i))] = [T0 + i];
    estado = reservar(estado, [{ chave: 'nova', max: 1, janelaMs: 10 * MIN }], T0 + MAX_CHAVES + 100).estado;
    expect(Object.keys(estado).length).toBeLessThanOrEqual(MAX_CHAVES);
    expect(estado.nova).toBeDefined();
  });
});
