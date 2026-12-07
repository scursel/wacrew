import { describe, expect, it } from "vitest";
import { copiarTexto, duracaoAvisoMs, textoCopia } from "./copiar-texto";

describe("copiarTexto", () => {
  it("reporta copiado quando a Clipboard API grava o texto", async () => {
    let gravado = "";
    const clipboard = {
      writeText: async (t: string) => {
        gravado = t;
      },
    };
    expect(await copiarTexto("oi", clipboard)).toBe("copiado");
    expect(gravado).toBe("oi");
  });

  it("reporta sem-clipboard em origem não segura (clipboard indefinido)", async () => {
    expect(await copiarTexto("oi", undefined)).toBe("sem-clipboard");
  });

  it("reporta recusado quando a gravação é rejeitada", async () => {
    const clipboard = {
      writeText: async () => {
        throw new Error("negado");
      },
    };
    expect(await copiarTexto("oi", clipboard)).toBe("recusado");
  });

  it("mantém a confirmação 2 s e o aviso de falha 5 s, para dar tempo de ler", () => {
    expect(duracaoAvisoMs("copiado")).toBe(2000);
    expect(duracaoAvisoMs("sem-clipboard")).toBe(5000);
    expect(duracaoAvisoMs("recusado")).toBe(5000);
  });

  it("diz ao usuário por que não copiou (http sem TLS) e confirma o sucesso", () => {
    expect(textoCopia("copiado")).toBe("Copiado");
    expect(textoCopia("sem-clipboard")).toMatch(/sem https/);
    expect(textoCopia("recusado")).toMatch(/recusou/);
  });
});
