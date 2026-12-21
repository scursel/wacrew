import { describe, expect, it } from "vitest";
import type { ContatoCrm } from "./contatos-crm";
import type { ExpedienteWebConfig } from "./expediente-comum";
import {
  dentroDoHorario,
  ehOptOut,
  proximaAberturaIso,
  textoPosVenda,
  vencendoEstaSemana,
} from "./posvenda";
import type { Veiculo } from "./veiculos";

// Seg 2026-12-14 11h Brasília = 14h UTC.
const AGORA = Date.parse("2026-12-14T14:00:00Z");

function veiculo(p: Partial<Veiculo>): Veiculo {
  return {
    id: "v1",
    placaNormalizada: "ABC1D23",
    modelo: "Civic",
    marca: "Honda",
    atualizadoEm: "2026-12-01T00:00:00.000Z",
    ...p,
  } as Veiculo;
}

function contato(p: Partial<ContatoCrm>): ContatoCrm {
  return {
    id: "dm-5511",
    nome: "Maria Silva",
    telefone: "5511",
    atualizadoEm: "2026-12-01T00:00:00.000Z",
    ...p,
  } as ContatoCrm;
}

describe("vencendoEstaSemana", () => {
  it("data do próximo serviço dentro de 7 dias entra; fora, não", () => {
    const dentro = { "dm-5511": contato({ veiculos: [veiculo({ proximo: { servico: "revisão", data: "2026-12-20" } })] }) };
    const fora = { "dm-5511": contato({ veiculos: [veiculo({ proximo: { servico: "revisão", data: "2026-12-22" } })] }) };
    expect(vencendoEstaSemana(dentro, AGORA)).toHaveLength(1);
    expect(vencendoEstaSemana(dentro, AGORA)[0]).toMatchObject({ motivo: "data", servico: "revisão" });
    expect(vencendoEstaSemana(fora, AGORA)).toEqual([]);
  });

  it("km atual atingindo o próximo entra mesmo com data distante", () => {
    const mapa = {
      "dm-5511": contato({
        veiculos: [veiculo({ kmAtual: 100500, proximo: { servico: "óleo", km: 100000, data: "2027-06-01" } })],
      }),
    };
    const itens = vencendoEstaSemana(mapa, AGORA);
    expect(itens[0]).toMatchObject({ motivo: "km", servico: "óleo" });
  });

  it("sem próximo: último óleo/revisão há ≥335 dias entra por tempo; recente fica fora", () => {
    const velho = { "dm-5511": contato({ veiculos: [veiculo({ ultimoOleo: { data: "2025-12-01" } })] }) };
    const novo = { "dm-5511": contato({ veiculos: [veiculo({ ultimoOleo: { data: "2026-10-01" } })] }) };
    expect(vencendoEstaSemana(velho, AGORA)[0]).toMatchObject({ motivo: "tempo", servico: "óleo" });
    expect(vencendoEstaSemana(novo, AGORA)).toEqual([]);
  });

  it("opt-out na ficha tira da lista mesmo vencendo", () => {
    const mapa = {
      "dm-5511": contato({
        posVendaOptOutEm: "2026-12-01T00:00:00.000Z",
        veiculos: [veiculo({ proximo: { servico: "revisão", data: "2026-12-20" } })],
      }),
    };
    expect(vencendoEstaSemana(mapa, AGORA)).toEqual([]);
  });

  it("opt-out no irmão LID/telefone da mesma linha tira da lista; outra linha não", () => {
    const contacts = {
      phones: new Map([
        ["40000000000001", "5511987650001"],
        ["5511987650001", "5511987650001"],
      ]),
      lids: new Set(["40000000000001"]),
    };
    const mapa = {
      "oficina--dm-40000000000001": contato({
        id: "oficina--dm-40000000000001",
        nome: "Maria LID",
        posVendaOptOutEm: "2026-12-01T00:00:00.000Z",
        veiculos: [veiculo({ proximo: { servico: "revisão", data: "2026-12-20" } })],
      }),
      "oficina--dm-5511987650001": contato({
        id: "oficina--dm-5511987650001",
        nome: "Maria Tel",
        veiculos: [veiculo({ proximo: { servico: "revisão", data: "2026-12-20" } })],
      }),
      "dm-5511987650001": contato({
        id: "dm-5511987650001",
        nome: "Maria Principal",
        veiculos: [veiculo({ proximo: { servico: "revisão", data: "2026-12-20" } })],
      }),
      "outra--dm-5511987650001": contato({
        id: "outra--dm-5511987650001",
        nome: "Maria Outra",
        veiculos: [veiculo({ proximo: { servico: "revisão", data: "2026-12-20" } })],
      }),
    };
    const itens = vencendoEstaSemana(mapa, AGORA, "America/Sao_Paulo", contacts);
    expect(itens.map((i) => i.contatoId).sort()).toEqual([
      "dm-5511987650001",
      "outra--dm-5511987650001",
    ]);
  });

  it("texto curto personalizado usa primeiro nome, veículo e serviço", () => {
    const item = vencendoEstaSemana(
      { "dm-5511": contato({ veiculos: [veiculo({ proximo: { servico: "revisão", data: "2026-12-20" } })] }) },
      AGORA,
    )[0] as NonNullable<ReturnType<typeof vencendoEstaSemana>[number]>;
    const texto = textoPosVenda(item);
    expect(texto).toContain("Maria");
    expect(texto).toContain("Civic");
    expect(texto).not.toContain("{");
  });
});

describe("ehOptOut", () => {
  it("só a palavra (com pontuação/espaço) conta", () => {
    for (const t of ["SAIR", "sair", " parar ", "stop!", "Parar."]) expect(ehOptOut(t), t).toBe(true);
    for (const t of ["quero sair daqui", "parei o carro", "vou parar aí", ""]) expect(ehOptOut(t), t).toBe(false);
  });
});

describe("expediente do pós-venda", () => {
  const cfg = {
    ativo: true,
    timezone: "America/Sao_Paulo",
    dias: {
      seg: ["08:00", "18:00"],
      ter: ["08:00", "18:00"],
      qua: ["08:00", "18:00"],
      qui: ["08:00", "18:00"],
      sex: ["08:00", "18:00"],
    },
    recado_dentro: "",
    recado_fora: "",
  } satisfies ExpedienteWebConfig;

  it("dentro do horário seg 11h sim; seg 21h não; sábado não", () => {
    expect(dentroDoHorario(new Date("2026-12-14T14:00:00Z"), cfg)).toBe(true);
    expect(dentroDoHorario(new Date("2026-12-15T00:30:00Z"), cfg)).toBe(false);
    expect(dentroDoHorario(new Date("2026-12-19T14:00:00Z"), cfg)).toBe(false);
  });

  it("próxima abertura na segunda 21h é terça 08h Brasília", () => {
    const iso = proximaAberturaIso(new Date("2026-12-15T00:30:00Z"), cfg);
    expect(iso).toBe("2026-12-15T11:00:00.000Z");
  });

  it("sem expediente ativo, aprovar agora não adia", () => {
    const t = new Date("2026-12-15T00:30:00Z");
    expect(proximaAberturaIso(t, { ...cfg, ativo: false })).toBe(t.toISOString());
    expect(dentroDoHorario(t, { ...cfg, ativo: false })).toBe(true);
  });
});
