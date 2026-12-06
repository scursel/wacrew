import { describe, expect, it } from "vitest";
import { ErroAntiFlood, erroAntiFlood } from "./anti-flood-feedback";

describe("erroAntiFlood", () => {
  it("não confunde 429 de outro serviço com anti-flood", () => {
    expect(erroAntiFlood(429, { error: "rate limit do 9router" }, "limite")).toBeUndefined();
    expect(erroAntiFlood(500, { anti_flood: { regra: "bloqueado" } }, "erro")).toBeUndefined();
    expect(erroAntiFlood(200, { anti_flood: { regra: "bloqueado" } }, "ok")).toBeUndefined();
  });

  it("preserva a decisão do coletor quando o corpo tem anti_flood.regra", () => {
    const e = erroAntiFlood(
      429,
      { error: "bloqueado pelo anti-flood", anti_flood: { regra: "bloqueado", requer_revisao: true, ler: { tool: "ler_mensagens", args: { grupo: "g" } }, liberar: { tool: "liberar_anti_flood", args: { grupo: "g" } } } },
      "bloqueado pelo anti-flood",
    );
    expect(e).toBeInstanceOf(ErroAntiFlood);
    expect(e?.feedback).toMatchObject({ regra: "bloqueado", requer_revisao: true });
  });
});
