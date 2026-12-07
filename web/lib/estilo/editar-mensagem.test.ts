import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { BASELINE_PADRAO } from "./baseline";
import { revisar } from "./revisar";

// O handler de `editar_mensagem` vive dentro de web/mcp/server.ts (um servidor
// MCP que sobe no import, então não dá para chamá-lo direto). Por isso:
// 1) confirmamos que a revisão, com `agora`, recusa "bom dia" à tarde (o que a
//    edição precisa barrar); 2) confirmamos que o registro real de
//    `editar_mensagem` chama revisar() com `agora: new Date()`.
const ctx = { ultimasMinhas: [] as string[], ultimasDoCliente: [] as string[], baseline: BASELINE_PADRAO };

/** Trecho do registerTool("editar_mensagem", ...) real, até o próximo registerTool. */
function blocoDoRegistroEditar(src: string): string {
  const m = /server\.registerTool\(\s*"editar_mensagem",/.exec(src);
  if (!m) return "";
  const inicio = m.index + m[0].length - '"editar_mensagem",'.length;
  const fim = src.indexOf("server.registerTool(", inicio);
  return src.slice(inicio, fim === -1 ? src.length : fim);
}

describe("editar_mensagem — revisão com horário", () => {
  it("revisar com agora recusa saudação de período errada (bom dia às 15h BRT)", () => {
    const tarde = new Date("2026-10-13T15:00:00-03:00");
    const r = revisar({ ...ctx, agora: tarde, baloes: ["Bom dia! subiu a correção"] });
    expect(r.ok).toBe(false);
    expect(r.hits.map((h) => h.regra)).toContain("saudacao_horario");
  });

  it("o handler de editar_mensagem passa agora: new Date() para revisar()", () => {
    const src = readFileSync(join(__dirname, "../../mcp/server.ts"), "utf8");
    const bloco = blocoDoRegistroEditar(src);
    expect(bloco).not.toBe("");
    expect(bloco).toMatch(/revisar\(\s*\{[^}]*agora:\s*new Date\(\)/);
  });
});
