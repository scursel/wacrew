import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { comportamentoDeRolagem, reduzirMovimento } from "./movimento";

function comMatchMedia(matches: boolean) {
  vi.stubGlobal("window", { matchMedia: () => ({ matches }) });
}

describe("movimento reduzido", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("rolagem é suave sem preferência de movimento reduzido", () => {
    comMatchMedia(false);
    expect(comportamentoDeRolagem()).toBe("smooth");
    expect(reduzirMovimento()).toBe(false);
  });

  it("rolagem é instantânea com movimento reduzido", () => {
    comMatchMedia(true);
    expect(comportamentoDeRolagem()).toBe("instant");
    expect(reduzirMovimento()).toBe(true);
  });

  it("fora do browser vale a rolagem suave", () => {
    expect(comportamentoDeRolagem()).toBe("smooth");
  });
});

// Os componentes são checados no código-fonte (o vitest deste repo roda em node, sem DOM):
// um teste só do helper passaria mesmo com todos os call sites revertidos.
const lerFonte = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");

describe("movimento reduzido nos componentes", () => {
// Só os call sites portados nesta frente (Bubble/Timeline). Os demais
  // (EquipeView, LinksView, NovaConversa, PainelCliente) ficam para as suas frentes;
  // o CopilotPanel não existe neste fork.
  const rolagens = ["../app/components/Timeline.tsx"];

  for (const rel of rolagens) {
    it(`${rel} rola pelo helper e não tem "smooth" fixo`, () => {
      const src = lerFonte(rel);
      expect(src).toContain("comportamentoDeRolagem()");
      expect(src).not.toContain('behavior: "smooth"');
    });
  }

  it("GifVideo começa sem autoplay/loop e mostra controles até ler a preferência", () => {
    const src = lerFonte("../app/components/chat/Bubble.tsx");
    const gif = src.slice(src.indexOf("function GifVideo"), src.indexOf("function Media("));
    expect(gif).toContain("useState(true)");
    expect(gif).toContain("controls={reduzir}");
    expect(gif).toContain("autoPlay={!reduzir}");
    expect(gif).toContain("loop={!reduzir}");
  });
});
