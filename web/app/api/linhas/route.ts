import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { NextResponse } from 'next/server';
import { readStatus } from '@/lib/config';
import { writeJsonAtomic } from '@/lib/json-store';
import {
  idDaLinhaPadrao,
  lerLinhas,
  portasReservadasDoAmbiente,
  validarRegistroLinhas,
  type Linha,
  type RegistroLinhas,
} from '@/lib/linhas';
import { DATA_DIR, controlUrlDaLinha } from '@/lib/paths';
import { slugify } from '@/lib/slug';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Cadastro de linhas de WhatsApp (multi-linha, fatia 8) — só dono.
 * GET: registro + saúde por linha (coletor vivo na porta + conexão do status).
 * POST {rotulo, cor?, ultimos4?}: cria a linha no `.linhas.json`; o supervisor
 * (que vigia o arquivo) sobe o coletor dela sozinho, em "aguardando QR".
 * PATCH {id, rotulo?, cor?, ultimos4?, ativa?}: edita rótulo/cor/número ou
 * ativa/desativa (desativar para o coletor dela; a padrão não desativa).
 * O pareamento (QR/código) acontece na aba da linha em Config › Conexão.
 */

const arquivoRegistro = () => join(DATA_DIR, '.linhas.json');

type SaudeLinha = 'desativada' | 'coletor-fora' | 'conectada' | 'aguardando' | 'desconectada';

async function saudeDaLinha(linha: Linha): Promise<SaudeLinha> {
  if (!linha.ativa) return 'desativada';
  let vivo = false;
  try {
    const res = await fetch(`${controlUrlDaLinha(linha.id)}/health`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(800),
    });
    vivo = res.ok;
  } catch {
    vivo = false;
  }
  if (!vivo) return 'coletor-fora';
  const status = await readStatus(linha.id);
  if (status.connection === 'open') return 'conectada';
  if (status.connection === 'qr' || status.connection === 'connecting') return 'aguardando';
  return 'desconectada';
}

async function comSaude(registro: RegistroLinhas) {
  return Promise.all(
    registro.linhas.map(async (linha) => ({ ...linha, saude: await saudeDaLinha(linha) })),
  );
}

export async function GET() {
  try {
    const registro = await lerLinhas(DATA_DIR);
    return NextResponse.json({ linhas: await comSaude(registro) });
  } catch (e) {
    // F10: registro presente mas inválido = 503 legível (nunca sintetizar por cima).
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'registro de linhas inválido' },
      { status: 503 },
    );
  }
}

function proximoPortaLivre(registro: RegistroLinhas): number {
  const usadas = new Set(registro.linhas.map((l) => l.controlPort));
  const reservadas = portasReservadasDoAmbiente();
  let porta = (registro.linhas.find((l) => l.padrao)?.controlPort ?? 4310) + 1;
  while (porta <= 65535 && (usadas.has(porta) || reservadas.has(porta))) porta += 1;
  return porta;
}

function proximoId(registro: RegistroLinhas, rotulo: string): string {
  // F12: aparar hífen final do corte (id terminando em "-" destruiria a chave).
  const base = slugify(rotulo).slice(0, 32).replace(/-+$/, '') || 'linha';
  const ids = new Set(registro.linhas.map((l) => l.id));
  if (!ids.has(base)) return base;
  for (let n = 2; ; n += 1) {
    const candidato = `${base.slice(0, 30).replace(/-+$/, '')}-${n}`;
    if (!ids.has(candidato)) return candidato;
  }
}

/**
 * F11 (CAS): leituras+escritas do registro serializadas neste processo —
 * dois POSTs simultâneos não leem o mesmo registro e se apagam. O supervisor
 * só lê; quem escreve é só esta rota.
 */
let cadeiaRegistro: Promise<unknown> = Promise.resolve();
function serializarRegistro<T>(fn: () => Promise<T>): Promise<T> {
  const exec = cadeiaRegistro.then(fn, fn);
  cadeiaRegistro = exec.then(
    () => undefined,
    () => undefined,
  );
  return exec;
}

async function gravarRegistro(registro: RegistroLinhas): Promise<RegistroLinhas> {
  const validado = validarRegistroLinhas(registro);
  await writeJsonAtomic(arquivoRegistro(), validado);
  return validado;
}

interface CorpoCriar {
  rotulo?: unknown;
  cor?: unknown;
  ultimos4?: unknown;
}

export async function POST(req: Request) {
  let body: CorpoCriar;
  try {
    body = (await req.json()) as CorpoCriar;
  } catch {
    return NextResponse.json({ error: 'JSON inválido' }, { status: 400 });
  }
  const rotulo = typeof body.rotulo === 'string' ? body.rotulo.trim() : '';
  if (!rotulo) return NextResponse.json({ error: 'informe o nome da linha (ex.: Oficina)' }, { status: 400 });

  // F11: ler→criar pastas→gravar serializado; pastas/arquivo ANTES do registro
  // (o supervisor pode subir o filho assim que o registro aparece).
  const resultado = await serializarRegistro(async () => {
    let registro: RegistroLinhas;
    try {
      registro = await lerLinhas(DATA_DIR);
    } catch (e) {
      return { status: 503 as const, erro: e instanceof Error ? e.message : 'registro de linhas inválido' };
    }
    const id = proximoId(registro, rotulo);
    const controlPort = proximoPortaLivre(registro);
    if (controlPort > 65535) {
      return { status: 400 as const, erro: 'sem porta de controle livre para a nova linha' };
    }
    const nova: Linha = {
      id,
      rotulo,
      cor: typeof body.cor === 'string' && body.cor.trim() ? body.cor.trim() : 'accent',
      ultimos4: typeof body.ultimos4 === 'string' ? body.ultimos4.trim() : '',
      controlPort,
      dataDir: `linhas/${id}`,
      authDir: `../auth/${id}`,
      groupsConfig: `../groups-${id}.config.json`,
      padrao: false,
      ativa: true,
    };
    // Pastas/arquivo inicial ANTES de gravar o registro (o filho cria o resto no boot).
    await mkdir(resolve(DATA_DIR, nova.dataDir), { recursive: true }).catch(() => {});
    await mkdir(resolve(DATA_DIR, nova.authDir), { recursive: true }).catch(() => {});
    const grupos = resolve(DATA_DIR, nova.groupsConfig);
    await writeFile(grupos, '[]\n', { flag: 'wx' }).catch(() => {});
    let validado: RegistroLinhas;
    try {
      validado = await gravarRegistro({ versao: 1, linhas: [...registro.linhas, nova] });
    } catch (e) {
      return { status: 400 as const, erro: e instanceof Error ? e.message : 'linha inválida' };
    }
    const criada = validado.linhas.find((l) => l.id === id) ?? nova;
    return { status: 201 as const, linha: criada };
  });
  if (resultado.status === 201) {
    return NextResponse.json({ linha: { ...resultado.linha, saude: 'aguardando' as SaudeLinha } }, { status: 201 });
  }
  return NextResponse.json({ error: resultado.erro }, { status: resultado.status });
}

interface CorpoEditar {
  id?: unknown;
  rotulo?: unknown;
  cor?: unknown;
  ultimos4?: unknown;
  ativa?: unknown;
}

export async function PATCH(req: Request) {
  let body: CorpoEditar;
  try {
    body = (await req.json()) as CorpoEditar;
  } catch {
    return NextResponse.json({ error: 'JSON inválido' }, { status: 400 });
  }
  const id = typeof body.id === 'string' ? body.id : '';
  if (!id) return NextResponse.json({ error: 'id da linha é obrigatório' }, { status: 400 });

  const resultado = await serializarRegistro(async () => {
    let registro: RegistroLinhas;
    try {
      registro = await lerLinhas(DATA_DIR);
    } catch (e) {
      return { status: 503 as const, erro: e instanceof Error ? e.message : 'registro de linhas inválido' };
    }
    const atual = registro.linhas.find((l) => l.id === id);
    if (!atual) return { status: 404 as const, erro: `linha desconhecida: "${id}"` };
    if (body.ativa === false && atual.id === idDaLinhaPadrao(registro)) {
      return { status: 400 as const, erro: 'a linha padrão não pode ser desativada' };
    }
    const editada: Linha = {
      ...atual,
      ...(typeof body.rotulo === 'string' && body.rotulo.trim() ? { rotulo: body.rotulo.trim() } : {}),
      ...(typeof body.cor === 'string' && body.cor.trim() ? { cor: body.cor.trim() } : {}),
      ...(typeof body.ultimos4 === 'string' ? { ultimos4: body.ultimos4.trim() } : {}),
      ...(typeof body.ativa === 'boolean' ? { ativa: body.ativa } : {}),
    };
    let validado: RegistroLinhas;
    try {
      validado = await gravarRegistro({
        versao: 1,
        linhas: registro.linhas.map((l) => (l.id === id ? editada : l)),
      });
    } catch (e) {
      return { status: 400 as const, erro: e instanceof Error ? e.message : 'linha inválida' };
    }
    return { status: 200 as const, linha: validado.linhas.find((l) => l.id === id) ?? editada };
  });
  if (resultado.status !== 200) {
    return NextResponse.json({ error: resultado.erro }, { status: resultado.status });
  }
  return NextResponse.json({ linha: { ...resultado.linha, saude: await saudeDaLinha(resultado.linha) } });
}
