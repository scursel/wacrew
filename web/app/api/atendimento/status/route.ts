import { NextResponse } from "next/server";
import { statusConferido } from "@/lib/coletor-vivo";
import { atendenteDoPedido, exigirChat, respostaDeErro } from "@/lib/equipe/acesso";
import { linhaDeChave, linhaPorId, linhasAtivas } from "@/lib/linhas";
import { idDaLinhaPadrao, linhaIdDoPedido, registroDeLinhas } from "@/lib/paths";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Só o estado da conexão: o QR de pareamento nunca sai pra equipe.
 * Com `?slug=<chave>`, a linha sai DA CHAVE no servidor e o chat precisa estar
 * na lista do atendente. Sem slug, vai o estado de cada linha que tem conversa
 * liberada pra ele — é assim que a Caixa identifica as desconectadas na lista.
 */
export async function GET(req: Request) {
  try {
    const a = await atendenteDoPedido();
    const slug = new URL(req.url).searchParams.get("slug");
    if (slug) {
      exigirChat(a, slug);
      const linhaId = linhaIdDoPedido(slug, null);
      const s = await statusConferido(linhaId);
      return NextResponse.json({
        connection: s.connection,
        linha: linhaId,
        rotulo: linhaPorId(linhaId, registroDeLinhas())?.rotulo ?? linhaId,
      });
    }
    const registro = registroDeLinhas();
    const comConversa = new Set([...a.chats].map((chave) => linhaDeChave(chave, registro)));
    const ids = linhasAtivas(registro)
      .filter((l) => comConversa.has(l.id))
      .map((l) => l.id);
    // Atendente ainda sem nenhuma conversa: vale a linha padrão, como antes.
    if (ids.length === 0) ids.push(idDaLinhaPadrao(registro));
    const linhas = await Promise.all(
      ids.map(async (id) => {
        const s = await statusConferido(id);
        return { id, rotulo: linhaPorId(id, registro)?.rotulo ?? id, connection: s.connection };
      }),
    );
    return NextResponse.json({ linhas });
  } catch (e) {
    return respostaDeErro(e);
  }
}
