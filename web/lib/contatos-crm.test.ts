import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  exportarContatosCsv,
  importarContatosCsv,
  lerContatosCrm,
  obterContatoCrm,
  removerContatoCrm,
  salvarContatoCrm,
  salvarVeiculosDoContato,
} from "./contatos-crm";
import { veiculosEfetivos } from "./veiculos";

describe("contatos-crm", () => {
  let dir = "";

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "wac-crm-"));
  });

  afterEach(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  it("cria, atualiza e remove contato preservando campos parciais", async () => {
    const salvo = await salvarContatoCrm(
      {
        id: "dm-5511999990000",
        nome: "Carlos Souza",
        telefone: "5511999990000",
        email: "carlos@oficina.com",
        empresa: "Oficina Central",
        camposCustom: { veiculo: "Gol 2020" },
      },
      dir,
    );
    expect(salvo.empresa).toBe("Oficina Central");

    const atualizado = await salvarContatoCrm(
      { id: "dm-5511999990000", nome: "Carlos Souza", telefone: "5511999990000", notas: "Cliente VIP" },
      dir,
    );
    expect(atualizado.email).toBe("carlos@oficina.com");
    expect(atualizado.notas).toBe("Cliente VIP");

    expect(await obterContatoCrm("dm-5511999990000", dir)).not.toBeNull();
    expect(await removerContatoCrm("dm-5511999990000", dir)).toBe(true);
    expect(await lerContatosCrm(dir)).toEqual({});
  });

  it("exporta e importa CSV com vírgula ou ponto-e-vírgula", async () => {
    const csv = `\uFEFFnome;telefone;email;empresa;etiquetas\n"Ana, Paula";5511988887777;ana@ex.com;AutoMix;VIP|Oficina\nLinha Sem Numero;;;;\n`;
    const res = await importarContatosCsv(csv, dir);
    expect(res).toEqual({ importados: 1, ignorados: 1 });

    const lista = Object.values(await lerContatosCrm(dir));
    expect(lista).toHaveLength(1);
    expect(lista[0]?.id).toBe("dm-5511988887777");
    expect(lista[0]?.etiquetas).toEqual(["VIP", "Oficina"]);

    const out = exportarContatosCsv(lista);
    expect(out).toContain('"Ana, Paula"');
    expect(out).toContain("VIP|Oficina");
  });
});


describe("veículos no contato", () => {
  let dir = "";
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "wac-crm-vei-"));
  });
  afterEach(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  it("round-trip de N veículos com placa normalizada e um principal", async () => {
    const salvo = await salvarVeiculosDoContato(
      {
        ids: ["dm-1"],
        id: "dm-1",
        nome: "Carlos",
        telefone: "5511",
        veiculos: [
          { id: "a", placa: "abc-1d23", modelo: "Civic", ano: 2021, medidaPneu: "205/55 R16" },
          { id: "b", placaNormalizada: "XYZ9876", modelo: "Gol", principal: true },
        ],
      },
      dir,
    );
    expect(salvo.veiculos).toHaveLength(2);
    expect(salvo.veiculos?.[0]?.placaNormalizada).toBe("ABC1D23");
    expect(salvo.veiculos?.filter((v) => v.principal)).toHaveLength(1);
    expect(salvo.veiculos?.find((v) => v.principal)?.modelo).toBe("Gol");
  });

  it("placa inválida e modelo vazio são recusados sem gravar", async () => {
    await expect(
      salvarVeiculosDoContato({ ids: ["dm-1"], id: "dm-1", veiculos: [{ placa: "AB123", modelo: "Civic" }] }, dir),
    ).rejects.toThrow("placa inválida");
    await expect(
      salvarVeiculosDoContato({ ids: ["dm-1"], id: "dm-1", veiculos: [{ placaNormalizada: "ABC1234", modelo: " " }] }, dir),
    ).rejects.toThrow("modelo");
    expect(await lerContatosCrm(dir)).toEqual({});
  });

  it("dedupe por equivalência: antiga e Mercosul da mesma placa viram um veículo só", async () => {
    const salvo = await salvarVeiculosDoContato(
      {
        ids: ["dm-1"],
        id: "dm-1",
        veiculos: [
          { id: "a", placaNormalizada: "ABC1234", modelo: "Civic" },
          { id: "b", placaNormalizada: "ABC1C34", modelo: "Civic Mercosul", principal: true },
        ],
      },
      dir,
    );
    expect(salvo.veiculos).toHaveLength(1);
    expect(salvo.veiculos?.[0]?.id).toBe("a");
    expect(salvo.veiculos?.[0]?.principal).toBe(true);
  });

  it("migração preguiçosa: legado vira sintético e o texto sobrevive ao salvar estruturado", async () => {
    await salvarContatoCrm(
      { id: "dm-1", nome: "Carlos", telefone: "5511", camposCustom: { veiculo: "Civic 2021 · ABC-1234" } },
      dir,
    );
    const antes = (await obterContatoCrm("dm-1", dir))!;
    const efetivos = veiculosEfetivos(antes);
    expect(efetivos[0]?.placaNormalizada).toBe("ABC1234");

    const editado = { ...efetivos[0], modelo: "Civic Touring", id: "v-novo" };
    const salvo = await salvarVeiculosDoContato({ ids: ["dm-1"], id: "dm-1", veiculos: [editado] }, dir);
    expect(salvo.veiculos?.[0]?.modelo).toBe("Civic Touring");
    expect(salvo.veiculos?.[0]?.legadoTexto).toBe("Civic 2021 · ABC-1234");
    // O campo legado continua intacto no arquivo (sai de cena só quando o dono limpar).
    expect(salvo.camposCustom?.veiculo).toBe("Civic 2021 · ABC-1234");
  });

  it("removerId filtra sobre a lista atual dentro da escrita atômica (sem lost update)", async () => {
    const dois = [
      { id: "a", placaNormalizada: "ABC1D23", modelo: "Civic" },
      { id: "b", placaNormalizada: "XYZ9876", modelo: "Gol" },
    ];
    await salvarVeiculosDoContato({ ids: ["dm-1"], id: "dm-1", veiculos: dois }, dir);
    // O dono adiciona um terceiro entre a leitura da rota e a remoção.
    await salvarVeiculosDoContato(
      { ids: ["dm-1"], id: "dm-1", veiculos: [...dois, { id: "c", placaNormalizada: "BRA2E19", modelo: "Onix" }] },
      dir,
    );
    const salvo = await salvarVeiculosDoContato(
      { ids: ["dm-1"], id: "dm-1", veiculos: [dois[1]], removerId: "a" },
      dir,
    );
    expect(salvo.veiculos?.map((v) => v.id)).toEqual(["b", "c"]);
  });

  it("salvarVeiculosDoContato acha o contato por id irmão e não toca nos outros campos", async () => {
    await salvarContatoCrm(
      { id: "dm-telefonico", nome: "Maria", telefone: "5511", email: "maria@ex.com", camposCustom: { obs: "x" } },
      dir,
    );
    const salvo = await salvarVeiculosDoContato(
      { ids: ["dm-lid", "dm-telefonico"], id: "dm-lid", veiculos: [{ placaNormalizada: "BRA2E19", modelo: "Onix" }] },
      dir,
    );
    expect(salvo.id).toBe("dm-telefonico");
    expect(salvo.email).toBe("maria@ex.com");
    expect(salvo.camposCustom?.obs).toBe("x");
    expect(salvo.veiculos?.[0]?.placaNormalizada).toBe("BRA2E19");
  });

  it("preserva posVendaOptOutEm ao incluir, editar e remover o último veículo", async () => {
    const optOut = "2026-12-01T12:00:00.000Z";
    await salvarContatoCrm(
      {
        id: "dm-1",
        nome: "Carlos",
        telefone: "5511",
        posVendaOptOutEm: optOut,
        veiculos: [{ id: "a", placaNormalizada: "ABC1D23", modelo: "Civic", principal: true, atualizadoEm: optOut }],
      },
      dir,
    );

    const comNovo = await salvarVeiculosDoContato(
      {
        ids: ["dm-1"],
        id: "dm-1",
        veiculos: [
          { id: "a", placaNormalizada: "ABC1D23", modelo: "Civic", principal: true },
          { id: "b", placaNormalizada: "XYZ9876", modelo: "Gol", principal: true },
        ],
      },
      dir,
    );
    expect(comNovo.posVendaOptOutEm).toBe(optOut);
    expect(comNovo.veiculos?.filter((v) => v.principal)).toHaveLength(1);

    const editado = await salvarVeiculosDoContato(
      {
        ids: ["dm-1"],
        id: "dm-1",
        veiculos: (comNovo.veiculos ?? []).map((v) => (v.id === "b" ? { ...v, modelo: "Gol 1.0" } : v)),
      },
      dir,
    );
    expect(editado.posVendaOptOutEm).toBe(optOut);

    const vazio = await salvarVeiculosDoContato(
      { ids: ["dm-1"], id: "dm-1", veiculos: [], removerId: "a" },
      dir,
    );
    // removerId filtra a lista atual; remove só "a" e ainda deixa "b".
    expect(vazio.posVendaOptOutEm).toBe(optOut);

    const semVeiculos = await salvarVeiculosDoContato(
      { ids: ["dm-1"], id: "dm-1", veiculos: [], removerId: "b" },
      dir,
    );
    expect(semVeiculos.veiculos).toBeUndefined();
    expect(semVeiculos.posVendaOptOutEm).toBe(optOut);
    expect((await obterContatoCrm("dm-1", dir))?.posVendaOptOutEm).toBe(optOut);
  });
});

describe('item 31 — salvar contato sem nome/telefone não sobrescreve', () => {
  it('conserva nome e telefone existentes quando o body só traz veículos', async () => {
    const { mkdtemp, rm } = await import('node:fs/promises');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const dir = await mkdtemp(join(tmpdir(), 'wac-crm-parcial-'));
    try {
      await salvarContatoCrm({ id: 'dm-551199', nome: 'Maria Real', telefone: '551199', atualizadoEm: '2026-12-21T10:00:00.000Z' }, dir);
      const salvo = await salvarContatoCrm(
        { id: 'dm-551199', veiculos: [{ id: 'v1', placaNormalizada: 'ABC1D23', modelo: 'Civic', principal: true, atualizadoEm: '2026-12-21T10:00:00.000Z' }] },
        dir,
      );
      expect(salvo.nome).toBe('Maria Real');
      expect(salvo.telefone).toBe('551199');
      expect(salvo.veiculos?.[0]?.modelo).toBe('Civic');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
