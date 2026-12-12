import { afterEach, describe, expect, it } from "vitest";
import { atualizarPresencaInterna, lerPresencaInterna, limparPresencaInterna, textoPresencaCabecalho } from "./presenca-interna";

describe("presenca-interna", () => {
  afterEach(() => {
    limparPresencaInterna();
  });

  it("retorna apenas os outros agentes ativos na mesma conversa", () => {
    expect(atualizarPresencaInterna("chat-1", { login: "ana", nome: "Ana" }, "vendo", 1000)).toEqual([]);
    const paraBruno = atualizarPresencaInterna("chat-1", { login: "bruno", nome: "Bruno" }, "digitando", 2000);
    expect(paraBruno).toHaveLength(1);
    expect(paraBruno[0]?.login).toBe("ana");

    const paraAna = atualizarPresencaInterna("chat-1", { login: "ana", nome: "Ana" }, "vendo", 3000);
    expect(paraAna).toHaveLength(1);
    expect(paraAna[0]).toMatchObject({ login: "bruno", estado: "digitando" });
  });

  it("remove ao sair e expira entradas após 15s", () => {
    atualizarPresencaInterna("chat-2", { login: "ana", nome: "Ana" }, "vendo", 1000);
    atualizarPresencaInterna("chat-2", { login: "bruno", nome: "Bruno" }, "digitando", 5000);

    // Ana sai explicitamente
    const restante = atualizarPresencaInterna("chat-2", { login: "ana", nome: "Ana" }, "saindo", 6000);
    expect(restante.map((x) => x.login)).toEqual(["bruno"]);

    // 20s depois, Bruno também já expirou (> 15s)
    const depois = atualizarPresencaInterna("chat-2", { login: "carla", nome: "Carla" }, "vendo", 25_000);
    expect(depois).toEqual([]);
  });

  it("lê os outros sem registrar presença e expira vencidos", () => {
    atualizarPresencaInterna("chat-3", { login: "ana", nome: "Ana" }, "vendo", 1000);
    atualizarPresencaInterna("chat-3", { login: "bruno", nome: "Bruno" }, "digitando", 2000);
    expect(lerPresencaInterna("chat-3", "ana", 3000).map((x) => x.login)).toEqual(["bruno"]);
    // Sem o heartbeat de ninguém, os dois vencem (> 15s) e o selo some sozinho.
    expect(lerPresencaInterna("chat-3", "carla", 30_000)).toEqual([]);
    expect(lerPresencaInterna("chat-inexistente", "ana", 3000)).toEqual([]);
  });

  it("monta a frase do cabeçalho com quem está digitando à frente", () => {
    expect(textoPresencaCabecalho([])).toBeNull();
    expect(
      textoPresencaCabecalho([{ login: "ana", nome: "Ana", estado: "vendo", atualizadoEm: 0 }]),
    ).toBe("Ana está nesta conversa agora");
    expect(
      textoPresencaCabecalho([
        { login: "ana", nome: "Ana", estado: "vendo", atualizadoEm: 0 },
        { login: "bia", nome: "Bia", estado: "digitando", atualizadoEm: 0 },
      ]),
    ).toBe("Bia está digitando nesta conversa agora");
  });
});
