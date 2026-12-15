import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  colunaDaEtapa,
  estadoInicial,
  estadoOficina,
  etapaDaColuna,
  moverCartao,
} from "./kanban";
import {
  definirEtapaOS,
  lerOS,
  limparEtapaOS,
  montarAvisoOS,
  osDaConversa,
  previsaoAtrasada,
} from "./os";

describe("OS-lite: etapas livres com histórico", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "wac-os-"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("qualquer etapa → qualquer outra, com histórico completo (oficina volta etapa)", async () => {
    const e1 = await definirEtapaOS("dm-5511", "recebido", { por: "ana", agora: new Date("2026-12-14T11:00:00Z") }, dir);
    expect(e1.etapa).toBe("recebido");
    const e2 = await definirEtapaOS("dm-5511", "em-servico", {
      por: "ana",
      previsaoEm: "2026-12-14T21:00:00.000Z",
      agora: new Date("2026-12-14T12:00:00Z"),
    }, dir);
    expect(e2.etapa).toBe("em-servico");
    expect(e2.previsaoEm).toBe("2026-12-14T21:00:00.000Z");
    const e3 = await definirEtapaOS("dm-5511", "avaliando", { por: "bruno", agora: new Date("2026-12-14T13:00:00Z") }, dir);
    expect(e3.etapa).toBe("avaliando");
    expect(e3.historico.map((h) => h.etapa)).toEqual(["recebido", "em-servico", "avaliando"]);
    expect(e3.historico[2]?.por).toBe("bruno");
    // Previsão não muda quando o campo não vem.
    expect(e3.previsaoEm).toBe("2026-12-14T21:00:00.000Z");

    const relido = await osDaConversa("dm-5511", dir);
    expect(relido?.etapa).toBe("avaliando");
    expect(Object.keys(await lerOS(dir))).toEqual(["dm-5511"]);
  });

  it("limparEtapaOS remove etapa e previsão, registra no histórico e não cria lixo quando vazio", async () => {
    expect(await limparEtapaOS("dm-vazio", { por: "@dono" }, dir)).toBeNull();
    expect(await lerOS(dir)).toEqual({});

    await definirEtapaOS("dm-5511", "em-servico", {
      por: "ana",
      previsaoEm: "2026-12-14T21:00:00.000Z",
      agora: new Date("2026-12-14T12:00:00Z"),
    }, dir);

    const limpo = await limparEtapaOS("dm-5511", {
      por: "@dono",
      agora: new Date("2026-12-14T14:00:00Z"),
    }, dir);
    expect(limpo?.etapa).toBeUndefined();
    expect(limpo?.previsaoEm).toBeUndefined();
    expect(previsaoAtrasada(limpo, Date.parse("2026-12-15T00:00:00Z"))).toBe(false);
    expect(limpo?.historico.map((h) => h.etapa)).toEqual(["em-servico", null]);
    expect(limpo?.historico[1]?.por).toBe("@dono");

    // Chamar de novo já limpo é idempotente no histórico.
    const limpo2 = await limparEtapaOS("dm-5511", {
      por: "@dono",
      agora: new Date("2026-12-14T14:05:00Z"),
    }, dir);
    expect(limpo2?.historico).toHaveLength(2);

    // Pode marcar novamente depois de remover.
    const reaberto = await definirEtapaOS("dm-5511", "recebido", {
      por: "ana",
      agora: new Date("2026-12-14T15:00:00Z"),
    }, dir);
    expect(reaberto.etapa).toBe("recebido");
    expect(reaberto.historico.map((h) => h.etapa)).toEqual(["em-servico", null, "recebido"]);
  });

  it("previsão vencida é derivada: nunca com pronto, sempre com etapa aberta vencida", async () => {
    const base = { atualizadoEm: "2026-12-14T11:00:00.000Z", historico: [] };
    const agora = Date.parse("2026-12-14T22:00:00.000Z");
    expect(previsaoAtrasada({ ...base, etapa: "em-servico", previsaoEm: "2026-12-14T21:00:00.000Z" }, agora)).toBe(true);
    expect(previsaoAtrasada({ ...base, etapa: "pronto", previsaoEm: "2026-12-14T21:00:00.000Z" }, agora)).toBe(false);
    expect(previsaoAtrasada({ ...base, etapa: "em-servico", previsaoEm: "2026-12-15T21:00:00.000Z" }, agora)).toBe(false);
    expect(previsaoAtrasada({ ...base, etapa: "em-servico" }, agora)).toBe(false);
    expect(previsaoAtrasada(null, agora)).toBe(false);
  });

  it("montarAvisoOS: template por etapa com veículo/previsão quando preenchidos", () => {
    const aviso = montarAvisoOS({
      etapa: "pronto",
      veiculoNome: "Civic 2021",
      placa: "ABC1D23",
      previsaoEm: "2026-12-14T21:00:00.000Z",
    });
    expect(aviso).toContain("Civic 2021");
    expect(aviso).toContain("pronto");
    const semVeiculo = montarAvisoOS({ etapa: "recebido" });
    expect(semVeiculo).toBe("Recebemos seu carro aqui na oficina. Já está com a gente!");
    const doPack = montarAvisoOS({
      etapa: "em-servico",
      veiculoNome: "Gol 2019",
      templatePack: "Seu {veiculo} ({placa}) está na etapa {etapa}{previsao}.",
      placa: "XYZ9A88",
      previsaoEm: "2026-12-15T14:00:00.000Z",
    });
    expect(doPack).toContain("do Gol 2019");
    expect(doPack).toContain("XYZ9A88");
    expect(doPack).toContain("em serviço");
    expect(doPack).not.toContain("{");
  });
});

describe("kanban modelo oficina ↔ OS", () => {
  it("estadoOficina semeia as 6 colunas com ids de etapa e mantém só cartões compatíveis", () => {
    const atual = moverCartao(estadoInicial(), "dm-1", "qualquer");
    const oficina = estadoOficina({ ...atual, cartoes: { "dm-1": "qualquer", "dm-2": "pronto" } });
    expect(oficina.modelo).toBe("oficina");
    expect(oficina.colunas.map((c) => c.id)).toEqual([
      "recebido",
      "avaliando",
      "aguardando-aprovacao",
      "aguardando-peca",
      "em-servico",
      "pronto",
    ]);
    expect(oficina.cartoes).toEqual({ "dm-2": "pronto" });
  });

  it("colunaDaEtapa/etapaDaColuna são inversas só no modelo oficina", () => {
    const oficina = estadoOficina(estadoInicial());
    for (const etapa of oficina.colunas.map((c) => c.id) as Array<Parameters<typeof colunaDaEtapa>[0]>) {
      expect(etapaDaColuna(oficina, colunaDaEtapa(etapa))).toBe(etapa);
    }
    expect(etapaDaColuna(estadoInicial(), "pronto")).toBeNull();
    expect(etapaDaColuna(oficina, "coluna-inexistente")).toBeNull();
  });

  it("modelo livre nunca toca na OS (etapaDaColuna null com o cartão movido)", () => {
    const livre = estadoInicial();
    const movido = moverCartao(livre, "dm-1", livre.colunas[0]?.id ?? "");
    expect(etapaDaColuna(movido, movido.colunas[0]?.id ?? "")).toBeNull();
  });
});

describe("kanban-store: modelo persiste", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "wac-kanban-os-"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("writeKanban/readKanban preservam modelo oficina", async () => {
    vi.stubEnv("WAC_DATA_DIR", dir);
    vi.stubEnv("DATA_DIR", dir);
    vi.resetModules();
    try {
      const store = await import("./kanban-store");
      await store.writeKanban(estadoOficina(estadoInicial()));
      const lido = await store.readKanban();
      expect(lido.modelo).toBe("oficina");
      expect(lido.colunas).toHaveLength(6);
    } finally {
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  });
});
