import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

let tmp: string;

vi.mock("@/lib/agendamento", () => ({
  lerAgendamentos: vi.fn(async () => ({
    p: { id: "p", chave: "dm-x", slug: "dm-x", servico: "principal", inicio: "2026-12-22T14:00:00.000Z", estado: "local", criadoEm: "", criadoPor: "b" },
    o: { id: "o", chave: "oficina--dm-x", slug: "dm-x", servico: "oficina", inicio: "2026-12-22T15:00:00.000Z", estado: "local", criadoEm: "", criadoPor: "b" },
  })),
  criarAgendamentoServico: vi.fn(),
}));

beforeAll(async () => {
  tmp = await mkdtemp(join(tmpdir(), "wac-ag-rota-"));
  await writeFile(
    join(tmp, ".linhas.json"),
    JSON.stringify({
      versao: 1,
      linhas: [
        { id: "principal", rotulo: "Principal", cor: "accent", ultimos4: "1111", controlPort: 4310, dataDir: ".", authDir: "../auth", groupsConfig: "../groups.config.json", padrao: true, ativa: true },
        { id: "oficina", rotulo: "Oficina", cor: "warn", ultimos4: "2222", controlPort: 4311, dataDir: "linhas/oficina", authDir: "../auth/oficina", groupsConfig: "../groups-oficina.config.json", padrao: false, ativa: true },
      ],
    }),
  );
  process.env.WAC_DATA_DIR = tmp;
});

afterAll(async () => {
  if (tmp) await rm(tmp, { recursive: true, force: true });
});

describe("GET /api/agendamentos?chave= não cruza linhas", () => {
  it("chave pura devolve só a principal; composta só a oficina", async () => {
    const { GET } = await import("../app/api/agendamentos/route");
    const rp = await GET(new Request("http://localhost/api/agendamentos?chave=dm-x"));
    expect(((await rp.json()) as { agendamentos: Array<{ id: string }> }).agendamentos.map((a) => a.id)).toEqual(["p"]);
    const ro = await GET(new Request("http://localhost/api/agendamentos?chave=oficina--dm-x"));
    expect(((await ro.json()) as { agendamentos: Array<{ id: string }> }).agendamentos.map((a) => a.id)).toEqual(["o"]);
  });
});
