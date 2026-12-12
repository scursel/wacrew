import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// Os componentes são TSX e o vitest aqui roda em ambiente node (sem DOM).
// Então o teste confere a guarda no código-fonte do handler de teclado:
// o Enter que confirma composição de IME não pode enviar nem executar.
const ler = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");

function handlerOnKeyDown(src: string): string {
  const inicio = src.indexOf("function onKeyDown(");
  if (inicio < 0) return "";
  const fim = src.indexOf("\n  }\n", inicio);
  return src.slice(inicio, fim < 0 ? undefined : fim);
}

const guarda = /if\s*\(\s*e\.nativeEvent\.isComposing\b[^)]*\)\s*return\b/;

// A guarda só vale se vier ANTES de qualquer tratamento de tecla no handler.
function guardaAntesDasTeclas(corpo: string): boolean {
  const g = corpo.search(guarda);
  if (g < 0) return false;
  const primeiraTecla = corpo.indexOf("e.key");
  return primeiraTecla < 0 || g < primeiraTecla;
}

describe("Enter durante composição de IME", () => {
  // O CopilotPanel não existe neste fork (componente removido): a guarda vale só na paleta.
  it("paleta de comandos ignora Enter enquanto há composição ativa", () => {
    const corpo = handlerOnKeyDown(ler("../app/components/CommandPalette.tsx"));
    expect(guardaAntesDasTeclas(corpo)).toBe(true);
  });
});
