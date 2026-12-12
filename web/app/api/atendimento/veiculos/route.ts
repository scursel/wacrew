import { NextResponse } from "next/server";
import {
  type Atendente,
  atendenteDoPedido,
  ErroHttp,
  exigirChat,
  irmaosLiberados,
  respostaDeErro,
} from "@/lib/equipe/acesso";
import { lerContatosCrm, salvarVeiculosDoContato, type ContatoCrm } from "@/lib/contatos-crm";
import { normalizarChave, slugDeChave } from "@/lib/linhas";
import { veiculosEfetivos } from "@/lib/veiculos";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Chave (composta) ou slug da conversa; o acesso se checa pelo slug. */
function chaveDoPedido(req: Request, body?: { chave?: unknown; slug?: unknown } | null): string {
  const url = new URL(req.url);
  const bruto =
    url.searchParams.get("chave") ??
    url.searchParams.get("slug") ??
    (typeof body?.chave === "string" ? body.chave : undefined) ??
    (typeof body?.slug === "string" ? body.slug : undefined) ??
    "";
  const chave = bruto.trim();
  if (!chave) throw new ErroHttp(400, "chave inválida");
  return chave;
}

async function resolverContato(a: Atendente, chave: string): Promise<{ contato: ContatoCrm | null; ids: string[] }> {
  const slug = slugDeChave(chave);
  const normalizada = normalizarChave(chave);
  const irmaos = await irmaosLiberados(a, slug).catch(() => [slug]);
  const ids = [...new Set([normalizada, chave, slug, ...irmaos])];
  const mapa = await lerContatosCrm();
  const contato = ids.map((id) => mapa[id]).find(Boolean) ?? null;
  return { contato, ids };
}

export async function GET(req: Request) {
  try {
    const a = await atendenteDoPedido();
    const chave = chaveDoPedido(req);
    exigirChat(a, slugDeChave(chave));
    const { contato } = await resolverContato(a, chave);
    return NextResponse.json({ veiculos: veiculosEfetivos(contato), contatoId: contato?.id ?? null });
  } catch (e) {
    return respostaDeErro(e);
  }
}

export async function POST(req: Request) {
  try {
    const a = await atendenteDoPedido();
    const body = (await req.json().catch(() => null)) as {
      chave?: unknown;
      slug?: unknown;
      veiculos?: unknown;
      nome?: unknown;
      telefone?: unknown;
    } | null;
    const chave = chaveDoPedido(req, body);
    exigirChat(a, slugDeChave(chave));
    if (!Array.isArray(body?.veiculos)) throw new ErroHttp(400, "veiculos deve ser uma lista");
    const { ids } = await resolverContato(a, chave);
    const contato = await salvarVeiculosDoContato({
      ids,
      id: normalizarChave(chave),
      nome: typeof body.nome === "string" ? body.nome : undefined,
      telefone: typeof body.telefone === "string" ? body.telefone : undefined,
      veiculos: body.veiculos,
    }).catch((e: unknown) => {
      throw new ErroHttp(400, e instanceof Error ? e.message : "veículos inválidos");
    });
    return NextResponse.json({ ok: true, contato, veiculos: veiculosEfetivos(contato) });
  } catch (e) {
    return respostaDeErro(e);
  }
}

export async function DELETE(req: Request) {
  try {
    const a = await atendenteDoPedido();
    const url = new URL(req.url);
    const chave = chaveDoPedido(req);
    const veiculoId = url.searchParams.get("id")?.trim() ?? "";
    if (!veiculoId) throw new ErroHttp(400, "id do veículo inválido");
    exigirChat(a, slugDeChave(chave));
    const { contato, ids } = await resolverContato(a, chave);
    if (!contato) throw new ErroHttp(404, "não encontrado");
    if (veiculoId === "legado" && !contato.veiculos?.length) {
      throw new ErroHttp(400, "veículo vindo do texto antigo: remova pelo dono na ficha do cliente");
    }
    const restantes = (contato.veiculos ?? []).filter((v) => v.id !== veiculoId);
    // removerId: o filtro roda sobre a lista atual na escrita atômica, não sobre esta leitura.
    const salvo = await salvarVeiculosDoContato({ ids, id: contato.id, veiculos: restantes, removerId: veiculoId });
    return NextResponse.json({ ok: true, contato: salvo, veiculos: veiculosEfetivos(salvo) });
  } catch (e) {
    return respostaDeErro(e);
  }
}
