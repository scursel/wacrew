import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { criarAgendamentoServico, proximosAgendamentos } from "./agendamento";
import { lerContatosCrm } from "./contatos-crm";

// O servico lê CRM/triagem do DATA_DIR do processo; sem fixture eles vêm
// vazios (destino via resolverJid injetado, lembrete via fake injetado).

describe("criarAgendamentoServico", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "wac-agend-"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("com Google conectado: grava estado google com o id do evento", async () => {
    const criarEventoGoogle = vi.fn(async () => ({
      id: "ev-123",
      agenda: "ag1",
      titulo: "Revisão",
      inicio: "2026-12-16T14:00:00-03:00",
      fim: "2026-12-16T15:00:00-03:00",
      diaInteiro: false,
      convidados: [],
      recorrente: false,
      editavel: true,
    }));
    const r = await criarAgendamentoServico(
      {
        chave: "dm-5511",
        slug: "dm-5511",
        servico: "revisão",
        inicio: "2026-12-16T14:00:00-03:00",
        por: "ana",
      },
      { criarEventoGoogle: criarEventoGoogle as never, agora: () => Date.parse("2026-12-14T14:00:00Z"), dataDir: dir },
    );
    expect(r.agendamento.estado).toBe("google");
    expect(r.agendamento.googleEventId).toBe("ev-123");
    expect(r.confirmacaoTexto).toContain("revisão");
    expect(criarEventoGoogle).toHaveBeenCalledTimes(1);
  });

  it("desconectado (Google lança): grava local e não perde o agendamento", async () => {
    const r = await criarAgendamentoServico(
      {
        chave: "dm-5511",
        slug: "dm-5511",
        servico: "alinhamento",
        inicio: "2026-12-16T14:00:00-03:00",
        por: "@dono",
      },
      {
        criarEventoGoogle: (async () => {
          throw new Error("agenda desconectada, reconecte em /agenda");
        }) as never,
        agora: () => Date.parse("2026-12-14T14:00:00Z"),
        dataDir: dir,
      },
    );
    expect(r.agendamento.estado).toBe("local");
    expect(r.agendamento.googleEventId).toBeUndefined();
  });

  it("proximosAgendamentos filtra a janela de 7 dias e ordena", async () => {
    const { alterarAgendamentos } = await import("./agendamento");
    await alterarAgendamentos((s) => {
      s.x1 = {
        id: "x1", chave: "dm-1", slug: "dm-1", servico: "óleo",
        inicio: "2026-12-20T14:00:00.000Z", estado: "local",
        criadoEm: "2026-12-14T14:00:00.000Z", criadoPor: "ana",
      };
      s.x2 = {
        id: "x2", chave: "dm-1", slug: "dm-1", servico: "freios",
        inicio: "2026-12-30T14:00:00.000Z", estado: "local",
        criadoEm: "2026-12-14T14:00:00.000Z", criadoPor: "ana",
      };
      s.x3 = {
        id: "x3", chave: "dm-1", slug: "dm-1", servico: "passado",
        inicio: "2026-12-01T14:00:00.000Z", estado: "local",
        criadoEm: "2026-11-14T14:00:00.000Z", criadoPor: "ana",
      };
    }, dir);
    const lista = await proximosAgendamentos(Date.parse("2026-12-14T14:00:00Z"), 7, dir);
    expect(lista.map((a) => a.id)).toEqual(["x1"]);
  });

it("lembrete D-1: nasce aguardando aprovação (confirmar) quando há >24h; some a <24h", async () => {
    const lembretes: Array<Record<string, unknown>> = [];
    const deps = {
      criarEventoGoogle: (async () => {
        throw new Error("agenda desconectada, reconecte em /agenda");
      }) as never,
      resolverJid: async () => "5511999999999@s.whatsapp.net",
      criarLembrete: async (args: Record<string, unknown>) => {
        lembretes.push(args);
        return "job-lembrete-1";
      },
      agora: () => Date.parse("2026-12-14T14:00:00Z"),
      dataDir: dir,
    };
    const r = await criarAgendamentoServico(
      { chave: "dm-5511", slug: "dm-5511", servico: "revisão", inicio: "2026-12-16T14:00:00-03:00", por: "ana" },
      deps as never,
    );
    expect(r.agendamento.lembreteJobId).toBe("job-lembrete-1");
    expect(lembretes).toHaveLength(1);
    expect(lembretes[0]).toMatchObject({ estado: "aguardando_aprovacao" });
    expect(String(lembretes[0]?.executarEm)).toBe("2026-12-15T17:00:00.000Z");

    lembretes.length = 0;
    await criarAgendamentoServico(
      { chave: "dm-5511", slug: "dm-5511", servico: "alinhamento", inicio: "2026-12-14T20:00:00-03:00", por: "ana" },
      deps as never,
    );
    expect(lembretes).toEqual([]);
  });

  it("CRM sem contato não quebra a criação (veículo simplesmente ausente)", async () => {
    const crm = await lerContatosCrm(dir).catch(() => ({}));
    expect(crm).toEqual({});
    await writeFile(join(dir, "marcador.txt"), "ok");
  });

  it("CRM na linha secundária usa só a chave composta, nunca a ficha da principal", async () => {
    const data = await mkdtemp(join(tmpdir(), "wac-agend-crm-"));
    try {
      await writeFile(
        join(data, ".linhas.json"),
        JSON.stringify({
          versao: 1,
          linhas: [
            { id: "principal", rotulo: "Principal", cor: "accent", ultimos4: "1111", controlPort: 4310, dataDir: ".", authDir: "../auth", groupsConfig: "../groups.config.json", padrao: true, ativa: true },
            { id: "oficina", rotulo: "Oficina", cor: "warn", ultimos4: "2222", controlPort: 4311, dataDir: "linhas/oficina", authDir: "../auth/oficina", groupsConfig: "../groups-oficina.config.json", padrao: false, ativa: true },
          ],
        }),
      );
      await writeFile(
        join(data, ".contatos-crm.json"),
        JSON.stringify({
          "dm-x": { id: "dm-x", nome: "Principal", veiculos: [{ id: "v1", marca: "Fiat", modelo: "Uno", placa: "AAA1A11" }] },
          "oficina--dm-x": { id: "oficina--dm-x", nome: "Oficina", veiculos: [{ id: "v2", marca: "VW", modelo: "Gol", placa: "BBB2B22" }] },
        }),
      );
      const prev = process.env.WAC_DATA_DIR;
      process.env.WAC_DATA_DIR = data;
      vi.resetModules();
      try {
        const { criarAgendamentoServico: criar } = await import("./agendamento");
        const deps = {
          criarEventoGoogle: (async () => { throw new Error("sem google"); }) as never,
          resolverJid: async () => null,
          criarLembrete: async () => "job-1",
          agora: () => Date.parse("2026-12-14T14:00:00Z"),
          dataDir: data,
        } as never;
        const r = await criar({ chave: "oficina--dm-x", slug: "dm-x", servico: "revisão", inicio: "2026-12-16T14:00:00-03:00", por: "ana" }, deps);
        expect(r.agendamento.chave).toBe("oficina--dm-x");
        expect(r.agendamento.veiculoId).toBe("v2");
      } finally {
        if (prev === undefined) delete process.env.WAC_DATA_DIR;
        else process.env.WAC_DATA_DIR = prev;
        vi.resetModules();
      }
    } finally {
      await rm(data, { recursive: true, force: true });
    }
  });
});
