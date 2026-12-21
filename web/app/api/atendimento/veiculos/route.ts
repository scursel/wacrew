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
import { normalizarChave } from "@/lib/linhas";
import { registroDeLinhas } from "@/lib/paths";
import { veiculosEfetivos, type Veiculo } from "@/lib/veiculos";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Resposta da equipe: só o necessário ao painel (sem e-mail/notas/campos privados). */
function respostaVeiculos(contato: ContatoCrm | null, veiculos?: Veiculo[]) {
  return {
    ok: true as const,
    contatoId: contato?.id ?? null,
    veiculos: veiculos ?? veiculosEfetivos(contato),
  };
}

/** Chave (composta) ou slug da conversa; o acesso se checa pela chave completa. */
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

/**
 * Resolve o contato CRM só entre ids da linha liberada (chave completa + irmãos
 * autorizados). Não mistura slug nu de outra linha.
 */
async function resolverContato(
  a: Atendente,
  chave: string,
): Promise<{ contato: ContatoCrm | null; ids: string[]; chaveNormalizada: string }> {
  const chaveNormalizada = normalizarChave(chave, registroDeLinhas());
  exigirChat(a, chaveNormalizada);
  const irmaos = await irmaosLiberados(a, chaveNormalizada).catch(() => [chaveNormalizada]);
  const ids = [...new Set([chaveNormalizada, ...irmaos])];
  const mapa = await lerContatosCrm();
  const contato = ids.map((id) => mapa[id]).find(Boolean) ?? null;
  return { contato, ids, chaveNormalizada };
}

export async function GET(req: Request) {
  try {
    const a = await atendenteDoPedido();
    const chave = chaveDoPedido(req);
    const { contato } = await resolverContato(a, chave);
    return NextResponse.json(respostaVeiculos(contato));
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
    if (!Array.isArray(body?.veiculos)) throw new ErroHttp(400, "veiculos deve ser uma lista");
    const { ids, chaveNormalizada } = await resolverContato(a, chave);
    const contato = await salvarVeiculosDoContato({
      ids,
      id: chaveNormalizada,
      nome: typeof body.nome === "string" ? body.nome : undefined,
      telefone: typeof body.telefone === "string" ? body.telefone : undefined,
      veiculos: body.veiculos,
    }).catch((e: unknown) => {
      throw new ErroHttp(400, e instanceof Error ? e.message : "veículos inválidos");
    });
    return NextResponse.json(respostaVeiculos(contato));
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
    const { contato, ids } = await resolverContato(a, chave);
    if (!contato) throw new ErroHttp(404, "não encontrado");
    if (veiculoId === "legado" && !contato.veiculos?.length) {
      throw new ErroHttp(400, "veículo vindo do texto antigo: remova pelo dono na ficha do cliente");
    }
    const restantes = (contato.veiculos ?? []).filter((v) => v.id !== veiculoId);
    // removerId: o filtro roda sobre a lista atual na escrita atômica, não sobre esta leitura.
    const salvo = await salvarVeiculosDoContato({
      ids,
      id: contato.id,
      veiculos: restantes,
      removerId: veiculoId,
    });
    return NextResponse.json(respostaVeiculos(salvo));
  } catch (e) {
    return respostaDeErro(e);
  }
}
