import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// Não há ambiente de DOM no vitest deste repo (node, sem jsdom/Playwright), então o
// contrato de acessibilidade da paleta é checado no código-fonte do componente.
const src = readFileSync(
  fileURLToPath(new URL("../app/components/CommandPalette.tsx", import.meta.url)),
  "utf8",
);

describe("CommandPalette: semântica de combobox/listbox (#68)", () => {
  it("input é combobox ligado à lista e à opção ativa", () => {
    expect(src).toContain('role="combobox"');
    expect(src).toContain('aria-label="Buscar grupo ou ação"');
    expect(src).toContain("aria-expanded={true}");
    expect(src).toContain("aria-controls={listboxId}");
    expect(src).toContain("aria-activedescendant=");
  });

  it("lista é listbox e cada item é option com aria-selected e id estável", () => {
    expect(src).toContain('role="listbox"');
    expect(src).toContain('role="option"');
    expect(src).toContain("aria-selected={isActive}");
    expect(src).toContain("id={optionId(c.id)}");
  });

  it("devolve o foco ao disparador ao fechar, exceto quando um comando navega", () => {
    expect(src).toContain("devolverFoco.current = false");
    expect(src).toContain("if (devolverFoco.current && opener?.isConnected) opener.focus();");
  });
});
