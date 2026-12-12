import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  devePerguntarCsat,
  lerCsat,
  lerEnviosCsat,
  marcarEnvioRespondidoCsat,
  parseRespostaCsat,
  registrarCsat,
  registrarEnvioCsat,
  resumoCsat,
  telefoneCanonicoDaDm,
  textoCsat,
} from "./csat";

describe("csat", () => {
  let dir = "";

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "wac-csat-"));
  });

  afterEach(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  it("registra notas de 1 a 5 e agrega média e distribuição", async () => {
    await registrarCsat({ slug: "c1", nota: 5, agente: "ana", comentario: "Ótimo" }, dir);
    await registrarCsat({ slug: "c2", nota: 4, agente: "ana" }, dir);
    await registrarCsat({ slug: "c3", nota: 3, agente: "bruno" }, dir);

    const lista = await lerCsat(dir);
    expect(lista).toHaveLength(3);

    const res = resumoCsat(lista);
    expect(res.total).toBe(3);
    expect(res.media).toBe(4);
    expect(res.distribuicao).toEqual({ 1: 0, 2: 0, 3: 1, 4: 1, 5: 1 });
    expect(res.porAgente.ana).toEqual({ total: 2, soma: 9, media: 4.5 });
  });

  it("rejeita notas fora do intervalo 1..5", async () => {
    await expect(registrarCsat({ slug: "c1", nota: 6 }, dir)).rejects.toThrow();
  });

  it("registro antigo sem campos novos lê normal; novos fazem round-trip", async () => {
    await registrarCsat({ slug: "c1", nota: 4, agente: "ana", departamentoId: "vendas", chave: "c1", linha: "principal", telefoneCanonico: "5511999999999" }, dir);
    await registrarCsat({ slug: "c2", nota: 2, agente: "ana", departamentoId: "oficina" }, dir);
    await registrarCsat({ slug: "c3", nota: 5 }, dir);
    const lista = await lerCsat(dir);
    expect(lista).toHaveLength(3);
    expect(lista.find((r) => r.slug === "c1")).toMatchObject({ departamentoId: "vendas", telefoneCanonico: "5511999999999" });
    const res = resumoCsat(lista);
    expect(res.porDepartamento.vendas).toEqual({ total: 1, soma: 4, media: 4 });
    expect(res.porDepartamento.oficina).toEqual({ total: 1, soma: 2, media: 2 });
    // Sem departamentoId: conta no total, não em porDepartamento.
    expect(Object.keys(res.porDepartamento).sort()).toEqual(["oficina", "vendas"]);
  });

  it("dedupe de 30 dias é por telefone canônico, inclusive entre linhas", async () => {
    const agora = Date.parse("2026-06-15T12:00:00.000Z");
    await registrarEnvioCsat({ telefoneCanonico: "5511999999999", chave: "oficina--dm-5511999999999", jobId: "j1", enviadoEm: "2026-06-10T12:00:00.000Z" }, dir);
    const envios = await lerEnviosCsat(dir);
    expect(devePerguntarCsat(envios, "5511999999999", agora)).toBe(false);
    expect(devePerguntarCsat(envios, "5511888888888", agora)).toBe(true);
    expect(devePerguntarCsat(envios, null, agora)).toBe(false);
    // 31 dias depois, pergunta de novo.
    expect(devePerguntarCsat(envios, "5511999999999", agora + 26 * 86_400_000)).toBe(true);
    // Resposta funde na leitura (patch append-only).
    await marcarEnvioRespondidoCsat("j1", 2, "2026-06-11T12:00:00.000Z", dir);
    const depois = await lerEnviosCsat(dir);
    expect(depois).toHaveLength(1);
    expect(depois[0]).toMatchObject({ jobId: "j1", nota: 2, respondidoEm: "2026-06-11T12:00:00.000Z" });
  });

  it("telefone canônico resolve LID pelo mapa e recusa grupo", () => {
    const phones = new Map([["123456789012345", "5511999999999"]]);
    expect(telefoneCanonicoDaDm("dm-123456789012345", phones)).toBe("5511999999999");
    expect(telefoneCanonicoDaDm("dm-5511999999999", phones)).toBe("5511999999999");
    expect(telefoneCanonicoDaDm("grupo-oficina", phones)).toBeNull();
  });

  it("parser aceita só nota 1–5 com comentário opcional no mesmo balão", () => {
    expect(parseRespostaCsat("2")).toEqual({ nota: 2 });
    expect(parseRespostaCsat(" 5 ")).toEqual({ nota: 5 });
    expect(parseRespostaCsat("2 - demorou demais")).toEqual({ nota: 2, comentario: "demorou demais" });
    expect(parseRespostaCsat("4: muito bom")).toEqual({ nota: 4, comentario: "muito bom" });
    expect(parseRespostaCsat("10")).toBeNull();
    expect(parseRespostaCsat("25")).toBeNull();
    expect(parseRespostaCsat("2abc")).toBeNull();
    expect(parseRespostaCsat("quero um orçamento")).toBeNull();
    expect(parseRespostaCsat("")).toBeNull();
  });

  it("texto da pergunta cita o veículo quando conhecido", () => {
    expect(textoCsat("Civic 2021")).toContain("com o seu Civic 2021?");
    expect(textoCsat()).toBe("Como foi o atendimento? Responde com uma nota de 1 a 5 por aqui. Se quiser, conta o motivo.");
    expect(textoCsat("  ")).not.toContain("seu ?");
  });
});
