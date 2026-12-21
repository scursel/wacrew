import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const RAIZ = fileURLToPath(new URL('../..', import.meta.url));
const TSX = join(RAIZ, 'node_modules/.bin/tsx');
const ATOMIC = pathToFileURL(join(RAIZ, 'src/storage/atomic.ts')).href;
const GROUPS = pathToFileURL(join(RAIZ, 'src/config/groups.ts')).href;
const OPTOUT = pathToFileURL(join(RAIZ, 'src/app/optout.ts')).href;
const JSON_STORE = pathToFileURL(join(RAIZ, 'web/lib/json-store.ts')).href;
const WEB_PUSH = pathToFileURL(join(RAIZ, 'web/lib/web-push.ts')).href;

function rodar(script: string, args: string[] = []): { done: Promise<string>; kill: () => void } {
  const filho = spawn(TSX, [script, ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
  let saida = '';
  let erro = '';
  filho.stdout.on('data', (d) => (saida += String(d)));
  filho.stderr.on('data', (d) => (erro += String(d)));
  const done = new Promise<string>((resolve, reject) => {
    filho.on('error', reject);
    filho.on('close', (code) => {
      if (code === 0) resolve(saida);
      else reject(new Error(`filho saiu ${code}\nstdout:${saida}\nstderr:${erro}`));
    });
  });
  return { done, kill: () => filho.kill('SIGKILL') };
}

async function esperarArquivo(path: string): Promise<void> {
  const fim = Date.now() + 15_000;
  for (;;) {
    try {
      await readFile(path, 'utf8');
      return;
    } catch {
      if (Date.now() > fim) throw new Error(`timeout esperando ${path}`);
      await new Promise((r) => setTimeout(r, 5));
    }
  }
}

describe('lock entre processos nos JSONs compartilhados', () => {
  let dir: string;
  const filhos: Array<{ kill: () => void }> = [];

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'wac-lock-proc-'));
  });

  afterEach(async () => {
    for (const f of filhos.splice(0)) f.kill();
    await rm(dir, { recursive: true, force: true });
  });

  it('watch em groups.config sobrevive ao sync do coletor concorrente com o painel', async () => {
    const arquivo = join(dir, 'groups.config.json');
    await writeFile(
      arquivo,
      JSON.stringify([
        { id: '1@g.us', name: 'Um', watch: false, slug: 'um' },
        { id: '2@g.us', name: 'Dois', watch: false, slug: 'dois' },
      ]),
    );
    const pronto = join(dir, 'pronto');
    const solta = join(dir, 'solta');
    const script = join(dir, 'coletor-groups.mts');
    await writeFile(
      script,
      `import { writeFile, readFile } from 'node:fs/promises';
import { GroupConfig } from ${JSON.stringify(GROUPS)};
const cfg = new GroupConfig(${JSON.stringify(arquivo)});
await cfg.load();
await writeFile(${JSON.stringify(pronto)}, '1');
for (;;) { try { await readFile(${JSON.stringify(solta)}, 'utf8'); break; } catch { await new Promise((r) => setTimeout(r, 5)); } }
await cfg.sync([
  { id: '1@g.us', name: 'Um Renomeado' },
  { id: '2@g.us', name: 'Dois' },
]);
`,
    );
    const filho = rodar(script);
    filhos.push(filho);
    await esperarArquivo(pronto);

    // Painel liga o watch enquanto o coletor já está com a cópia antiga em memória.
    const { alterarJsonAtomico } = await import('../../web/lib/json-store');
    await alterarJsonAtomico<Array<{ id: string; watch: boolean }>>(arquivo, [], (lista) => {
      const alvo = lista.find((g) => g.id === '1@g.us');
      if (alvo) alvo.watch = true;
    });
    await writeFile(solta, '1');
    await filho.done;

    const disco = JSON.parse(await readFile(arquivo, 'utf8')) as Array<{
      id: string;
      name: string;
      watch: boolean;
      slug?: string;
    }>;
    const g1 = disco.find((g) => g.id === '1@g.us');
    expect(g1?.watch).toBe(true);
    expect(g1?.slug).toBe('um');
    expect(g1?.name).toBe('Um Renomeado');
  });

  it('opt-out no CRM não se perde quando o painel grava a mesma ficha ao mesmo tempo', async () => {
    const arquivo = join(dir, '.contatos-crm.json');
    await writeFile(
      arquivo,
      JSON.stringify({
        painel: { id: 'painel', nome: 'Painel', telefone: '1', veiculos: [] },
        cliente: { id: 'cliente', nome: 'Cliente', telefone: '2', veiculos: [] },
      }),
    );
    const dentro = join(dir, 'painel-dentro');
    const script = join(dir, 'coletor-optout.mts');
    await writeFile(
      script,
      `import { registrarOptOut } from ${JSON.stringify(OPTOUT)};
await registrarOptOut(${JSON.stringify(arquivo)}, ['cliente'], '2026-12-21T10:00:00.000Z');
`,
    );

    const { alterarJsonAtomico } = await import('../../web/lib/json-store');
    // Painel segura a transação de escrita por 200 ms; o coletor dispara no meio.
    const painel = alterarJsonAtomico<Record<string, Record<string, unknown>>>(
      arquivo,
      {},
      async (crm) => {
        crm.painel = { ...(crm.painel as Record<string, unknown>), nome: 'Painel Atualizado' };
        await writeFile(dentro, '1');
        await new Promise((r) => setTimeout(r, 1200));
      },
    );
    await esperarArquivo(dentro);
    const filho = rodar(script);
    filhos.push(filho);
    await Promise.all([painel, filho.done]);

    const disco = JSON.parse(await readFile(arquivo, 'utf8')) as Record<
      string,
      Record<string, unknown>
    >;
    expect(disco.cliente?.posVendaOptOutEm).toBe('2026-12-21T10:00:00.000Z');
    expect(disco.painel?.nome).toBe('Painel Atualizado');
  });

  it('inscrições no push não somem quando coletor e painel escrevem juntos', async () => {
    const arquivo = join(dir, '.push-subscriptions.json');
    await writeFile(arquivo, '[]\n');
    const dentro = join(dir, 'coletor-dentro');
    const coletorScript = join(dir, 'coletor-push.mts');
    await writeFile(
      coletorScript,
      `import { readFile, writeFile } from 'node:fs/promises';
import { serializarArquivo, writeJsonAtomicNode } from ${JSON.stringify(ATOMIC)};
const arquivo = ${JSON.stringify(arquivo)};
await serializarArquivo(arquivo, async () => {
  const lista = JSON.parse(await readFile(arquivo, 'utf8'));
  lista.push({ endpoint: 'https://push.example/coletor', keys: { p256dh: 'k', auth: 'a' }, usuario: 'dono', criadoEm: '2026-01-01T00:00:00Z' });
  await writeFile(${JSON.stringify(dentro)}, '1');
  for (;;) { try { await readFile(${JSON.stringify(dentro + '-painel')}, 'utf8'); break; } catch { await new Promise((r) => setTimeout(r, 5)); } }
  await writeJsonAtomicNode(arquivo, lista);
});
`,
    );
    const painelScript = join(dir, 'painel-push.mts');
    await writeFile(
      painelScript,
      `import { readFile, writeFile } from 'node:fs/promises';
import { salvarSubscription } from ${JSON.stringify(WEB_PUSH)};
for (;;) { try { await readFile(${JSON.stringify(dentro)}, 'utf8'); break; } catch { await new Promise((r) => setTimeout(r, 5)); } }
await writeFile(${JSON.stringify(dentro + '-painel')}, '1');
for (let i = 0; i < 10; i++) {
  await salvarSubscription({ endpoint: 'https://push.example/painel-' + i, keys: { p256dh: 'k', auth: 'a' }, usuario: 'operador' }, ${JSON.stringify(dir)});
}
`,
    );
    const coletor = rodar(coletorScript);
    filhos.push(coletor);
    await esperarArquivo(dentro);
    const painel = rodar(painelScript);
    filhos.push(painel);
    await Promise.all([coletor.done, painel.done]);

    const disco = JSON.parse(await readFile(arquivo, 'utf8')) as Array<{ endpoint: string }>;
    const endpoints = new Set(disco.map((s) => s.endpoint));
    expect(endpoints.has('https://push.example/coletor')).toBe(true);
    for (let i = 0; i < 10; i++)
      expect(endpoints.has(`https://push.example/painel-${i}`)).toBe(true);
    expect(endpoints.size).toBe(11);
  });

  it('dois processos alterando o mesmo JSON por alterarJsonAtomico não perdem escritas', async () => {
    const arquivo = join(dir, 'contador.json');
    const go = join(dir, 'go');
    const script = join(dir, 'soma.mts');
    await writeFile(
      script,
      `import { readFile } from 'node:fs/promises';
import { alterarJsonAtomico } from ${JSON.stringify(JSON_STORE)};
const [arquivo, prefixo] = process.argv.slice(2);
for (;;) { try { await readFile(${JSON.stringify(go)}, 'utf8'); break; } catch { await new Promise((r) => setTimeout(r, 5)); } }
for (let i = 0; i < 20; i++) {
  await alterarJsonAtomico<string[]>(arquivo, [], (lista) => { lista.push(prefixo + '-' + i); });
}
`,
    );
    const a = rodar(script, [arquivo, 'a']);
    const b = rodar(script, [arquivo, 'b']);
    filhos.push(a, b);
    await new Promise((r) => setTimeout(r, 100));
    await writeFile(go, '1');
    await Promise.all([a.done, b.done]);
    const final = JSON.parse(await readFile(arquivo, 'utf8')) as string[];
    expect(final).toHaveLength(40);
    expect(new Set(final).size).toBe(40);
  });
});
