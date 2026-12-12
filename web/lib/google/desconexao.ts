/**
 * Pede ao servidor para desconectar o Google Agenda. Devolve true só quando o
 * servidor respondeu ok: a tela só pode mostrar "desconectado" depois disso.
 */
export async function pedirDesconexao(fazer: typeof fetch = fetch): Promise<boolean> {
  try {
    const res = await fazer("/api/google/desconectar", { method: "POST" });
    return res.ok;
  } catch {
    return false;
  }
}
