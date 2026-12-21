import { mkdirSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

/**
 * F6/F10/F11/F12 no supervisor (planoAtual direto, sem subir processos):
 * os filhos recebem os arquivos globais do painel; registro inválido cai
 * para a principal do ambiente declaradamente (mesma validação do painel).
 */
type Plano = {
  origem: string;
  erros: string[];
  coletores: Array<{ id: string; env: Record<string, string> }>;
};

let raiz = '';
let painel = '';

const registroDuas = (extraOficina: Record<string, unknown> = {}) => ({
  versao: 1,
  linhas: [
    {
      id: 'principal', rotulo: 'Principal', padrao: true, ativa: true, controlPort: 4310,
      dataDir: '.', authDir: '../auth', groupsConfig: '../groups.config.json',
    },
    {
      id: 'oficina', rotulo: 'Oficina', padrao: false, ativa: true, controlPort: 4311,
      dataDir: 'linhas/oficina', authDir: '../auth/oficina', groupsConfig: '../groups-oficina.config.json',
      ...extraOficina,
    },
  ],
});

beforeEach(async () => {
  raiz = await mkdtemp(join(tmpdir(), 'wac-sup-globais-'));
  painel = join(raiz, 'data');
  mkdirSync(painel, { recursive: true });
});

afterEach(async () => {
  await rm(raiz, { recursive: true, force: true });
});

async function plano(): Promise<Plano> {
  const mod = (await import('./supervisor.mjs')) as unknown as {
    planoAtual: (env?: Record<string, string | undefined>) => Plano;
  };
  return mod.planoAtual({ WAC_DATA_DIR: painel });
}

describe('planoAtual — arquivos globais nos filhos (F6/F7)', () => {
  it('2 linhas: Oficina recebe triagem/equipe/push/VAPID/CRM/expediente da raiz + padrão', async () => {
    writeFileSync(join(painel, '.linhas.json'), JSON.stringify(registroDuas()));
    const p = await plano();
    expect(p.erros).toEqual([]);
    const oficina = p.coletores.find((c) => c.id === 'oficina');
    expect(oficina?.env.WAC_TRIAGE_FILE).toBe(join(painel, '.triage.json'));
    expect(oficina?.env.WAC_TEAM_FILE).toBe(join(painel, '.team.json'));
    expect(oficina?.env.WAC_PUSH_SUBS_FILE).toBe(join(painel, '.push-subscriptions.json'));
    expect(oficina?.env.WAC_VAPID_FILE).toBe(join(painel, '.vapid-keys.json'));
    expect(oficina?.env.WAC_CRM_FILE).toBe(join(painel, '.contatos-crm.json'));
    expect(oficina?.env.WAC_EXPEDIENTE_FILE).toBe(join(painel, 'expediente.json'));
    expect(oficina?.env.WAC_WEBHOOKS_FILE).toBe(join(painel, '.webhooks.json'));
    expect(oficina?.env.CONTROL_ALLOWED_DIRS).toBe(painel);
    expect(oficina?.env.WAC_LINHA_PADRAO_ID).toBe('principal');
    const principal = p.coletores.find((c) => c.id === 'principal');
    expect(principal?.env.WAC_TRIAGE_FILE).toBe(join(painel, '.triage.json'));
    expect(principal?.env.WAC_WEBHOOKS_FILE).toBe(join(painel, '.webhooks.json'));
  });

  it('1 linha sem registro: principal do ambiente com os globais do DATA_DIR', async () => {
    const p = await plano();
    expect(p.coletores.map((c) => c.id)).toEqual(['principal']);
    expect(p.coletores[0]?.env.WAC_TRIAGE_FILE).toBe(join(painel, '.triage.json'));
    expect(p.coletores[0]?.env.WAC_LINHA_PADRAO_ID).toBe('principal');
  });
});

describe('planoAtual — registro inválido = mesma validação do painel (F10)', () => {
  it('rótulo vazio na Oficina derruba o registro inteiro para a principal do ambiente', async () => {
    writeFileSync(join(painel, '.linhas.json'), JSON.stringify(registroDuas({ rotulo: ' ' })));
    const p = await plano();
    expect(p.coletores.map((c) => c.id)).toEqual(['principal']);
    expect(p.erros.join(' ')).toMatch(/rotulo/);
  });

  it('id com -- é inválido nas duas validações', async () => {
    writeFileSync(join(painel, '.linhas.json'), JSON.stringify(registroDuas({ id: 'a--b' })));
    const p = await plano();
    expect(p.coletores.map((c) => c.id)).toEqual(['principal']);
    expect(p.erros.join(' ')).toMatch(/id .*inválido|inválido/);
  });

  it('porta reservada (painel) é recusada', async () => {
    writeFileSync(join(painel, '.linhas.json'), JSON.stringify(registroDuas({ controlPort: 3000 })));
    const p = await plano();
    expect(p.coletores).toHaveLength(1);
    expect(p.erros.join(' ')).toMatch(/reservada/);
  });
});

describe('adquirirLock — publicação atômica (F11)', () => {
  it('arquivo vazio legado (janela do open/wx) é tratado como dono morto e adquirido', async () => {
    const arquivo = join(painel, '.supervisor.lock');
    writeFileSync(arquivo, ''); // crash entre open e write na versão antiga
    const mod = (await import('./supervisor.mjs')) as unknown as {
      adquirirLock: (a: string) => () => void;
    };
    const liberar = mod.adquirirLock(arquivo);
    // Publicação atômica: o arquivo já nasce preenchido com o token — nunca vazio.
    const { readFileSync, existsSync } = await import('node:fs');
    expect(readFileSync(arquivo, 'utf8').trim().split(/\s+/)[0]).toBe(String(process.pid));
    liberar();
    expect(existsSync(arquivo)).toBe(false);
  });
});
