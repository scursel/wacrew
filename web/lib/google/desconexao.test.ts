import { describe, expect, it } from "vitest";
import { pedirDesconexao } from "./desconexao";

describe("pedirDesconexao", () => {
  it("só confirma a desconexão quando o servidor responde ok", async () => {
    const ok = await pedirDesconexao(async () => new Response("{}", { status: 200 }));
    const falhou = await pedirDesconexao(async () => new Response("{}", { status: 500 }));
    const semRede = await pedirDesconexao(async () => {
      throw new TypeError("network down");
    });
    expect(ok).toBe(true);
    expect(falhou).toBe(false);
    expect(semRede).toBe(false);
  });
});
