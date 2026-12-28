import { permissoesMensagem } from "../acoes-mensagem";
import { readGroupRecords } from "../data";
import { type Atendente, ErroHttp, irmaosLiberados } from "./acesso";
import { registrosDaConversa } from "./envio";

/** Resolve o alvo exato inclusive quando o WhatsApp dividiu o privado em telefone e LID. */
export async function alvoMensagem(atendente: Atendente, slug: string, msgId: string, acao: "editar" | "apagar") {
  const registros = await registrosDaConversa(await irmaosLiberados(atendente, slug), readGroupRecords);
  const alvo = registros.find((r) => r.id === msgId);
  if (!alvo?.groupJid) throw new ErroHttp(404, "Mensagem não encontrada nesta conversa.");
  if (!permissoesMensagem(alvo, atendente.usuario.login)[acao]) {
    throw new ErroHttp(403, "Você não pode alterar esta mensagem.");
  }
  return alvo;
}
