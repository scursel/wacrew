import type { MessageView } from "./data";

type Alvo = Pick<MessageView, "id" | "fromMe" | "ator" | "usuario" | "type" | "text" | "deleted">;

/** Na área da equipe, fromMe identifica a conta compartilhada. O login distingue quem enviou pelo painel. */
export function permissoesMensagem(m: Alvo, loginAtendente: string | null) {
  const disponivel = Boolean(m.id) && !m.deleted && m.type !== "call";
  const propria = disponivel && m.fromMe === true &&
    (loginAtendente === null || (m.ator === "painel" && !!loginAtendente && m.usuario === loginAtendente));
  return {
    disponivel,
    editar: propria && m.type === "text" && Boolean(m.text?.trim()),
    apagar: propria,
  };
}
