import { NextResponse } from "next/server";
import { atendenteDoPedido, ErroHttp, exigirChat, respostaDeErro } from "@/lib/equipe/acesso";
import { ETAPAS_OS, definirEtapaOS, limparEtapaOS, type EtapaOS } from "@/lib/os";
import { contextoOS } from "@/lib/os-servico";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function chaveDe(req: Request, corpo?: Record<string, unknown> | null): string {
  const daQuery = new URL(req.url).searchParams.get("chave") ?? "";
  const doCorpo =
    (typeof corpo?.chave === "string" ? corpo.chave : "") ||
    (typeof corpo?.slug === "string" ? corpo.slug : "");
  return (daQuery || doCorpo).trim();
}

/** GET ?chave= — etapa atual da OS (equipe, só chats liberados). */
export async function GET(req: Request) {
  try {
    const a = await atendenteDoPedido();
    const chave = chaveDe(req);
    if (!chave) throw new ErroHttp(400, "chave inválida");
    exigirChat(a, chave);
    return NextResponse.json({ chave, ...(await contextoOS(chave)) });
  } catch (e) {
    return respostaDeErro(e);
  }
}

/** POST {chave, etapa, previsaoEm?, nota?} — a equipe opera a OS pela conversa (etapa: null|"" limpa). */
export async function POST(req: Request) {
  try {
    const a = await atendenteDoPedido();
    const corpo = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
    const chave = chaveDe(req, corpo);
    if (!chave) throw new ErroHttp(400, "chave inválida");
    exigirChat(a, chave);
    const nota = typeof corpo.nota === "string" ? corpo.nota : undefined;
    if (corpo.etapa === null || corpo.etapa === "") {
      await limparEtapaOS(chave, { por: a.usuario.login, nota });
      const ctx = await contextoOS(chave);
      return NextResponse.json({ ok: true, chave, ...ctx });
    }
    const etapa = corpo.etapa as EtapaOS;
    if (!(ETAPAS_OS as string[]).includes(etapa)) {
      throw new ErroHttp(400, "etapa inválida");
    }
    await definirEtapaOS(chave, etapa, {
      por: a.usuario.login,
      previsaoEm: typeof corpo.previsaoEm === "string" ? corpo.previsaoEm : null,
      nota,
      veiculoId: typeof corpo.veiculoId === "string" ? corpo.veiculoId : undefined,
    });
    const ctx = await contextoOS(chave);
    return NextResponse.json({ ok: true, chave, ...ctx });
  } catch (e) {
    return respostaDeErro(e);
  }
}

/** DELETE ?chave= — a equipe remove a marcação da etapa atual da OS. */
export async function DELETE(req: Request) {
  try {
    const a = await atendenteDoPedido();
    const corpo = ((await req.json().catch(() => null)) ?? null) as Record<string, unknown> | null;
    const chave = chaveDe(req, corpo);
    if (!chave) throw new ErroHttp(400, "chave inválida");
    exigirChat(a, chave);
    await limparEtapaOS(chave, {
      por: a.usuario.login,
      nota: typeof corpo?.nota === "string" ? corpo.nota : undefined,
    });
    const ctx = await contextoOS(chave);
    return NextResponse.json({ ok: true, chave, ...ctx });
  } catch (e) {
    return respostaDeErro(e);
  }
}
