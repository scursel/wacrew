import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./os", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./os")>();
  return {
    ...actual,
    definirEtapaOS: vi.fn(async () => ({ atualizadoEm: "", historico: [] })),
    limparEtapaOS: vi.fn(async () => null),
  };
});

vi.mock("./os-servico", () => ({
  contextoOS: vi.fn(async () => ({
    estado: null,
    atrasada: false,
    destinoJid: "5511999999999@s.whatsapp.net",
    avisoSugerido: null,
  })),
}));

vi.mock("./equipe/acesso", () => ({
  atendenteDoPedido: vi.fn(async () => ({ usuario: { login: "ana" } })),
  exigirChat: vi.fn(),
  ErroHttp: class ErroHttp extends Error {
    constructor(public status: number, message: string) {
      super(message);
    }
  },
  respostaDeErro: vi.fn((e: unknown) => {
    const status = typeof (e as { status?: number })?.status === "number" ? (e as { status: number }).status : 500;
    const msg = e instanceof Error ? e.message : "erro";
    return Response.json({ error: msg }, { status });
  }),
}));

import { DELETE as deleteAtendimentoOS, POST as postAtendimentoOS } from "../app/api/atendimento/os/route";
import { DELETE as deleteOS, POST as postOS } from "../app/api/os/route";
import { exigirChat } from "./equipe/acesso";
import { definirEtapaOS, limparEtapaOS } from "./os";

describe("rotas /api/os e /api/atendimento/os: remover marcação", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("POST /api/os com etapa null ou vazia limpa a etapa atual", async () => {
    const r1 = await postOS(
      new Request("http://localhost/api/os", {
        method: "POST",
        body: JSON.stringify({ chave: "dm-5511", etapa: null }),
      }),
    );
    expect(r1.status).toBe(200);
    expect(limparEtapaOS).toHaveBeenCalledWith("dm-5511", { por: "@dono", nota: undefined });
    expect(definirEtapaOS).not.toHaveBeenCalled();

    vi.clearAllMocks();
    const r2 = await postOS(
      new Request("http://localhost/api/os", {
        method: "POST",
        body: JSON.stringify({ slug: "dm-5511", etapa: "" }),
      }),
    );
    expect(r2.status).toBe(200);
    expect(limparEtapaOS).toHaveBeenCalledWith("dm-5511", { por: "@dono", nota: undefined });
  });

  it("DELETE /api/os limpa a etapa atual", async () => {
    const r = await deleteOS(new Request("http://localhost/api/os?chave=dm-5511", { method: "DELETE" }));
    expect(r.status).toBe(200);
    expect(limparEtapaOS).toHaveBeenCalledWith("dm-5511", { por: "@dono", nota: undefined });
  });

  it("POST /api/os rejeita etapa desconhecida", async () => {
    const r = await postOS(
      new Request("http://localhost/api/os", {
        method: "POST",
        body: JSON.stringify({ chave: "dm-5511", etapa: "invalida" }),
      }),
    );
    expect(r.status).toBe(400);
    expect(limparEtapaOS).not.toHaveBeenCalled();
    expect(definirEtapaOS).not.toHaveBeenCalled();
  });

  it("POST e DELETE /api/atendimento/os exigem permissão no chat e limpam como login do atendente", async () => {
    const r1 = await postAtendimentoOS(
      new Request("http://localhost/api/atendimento/os", {
        method: "POST",
        body: JSON.stringify({ chave: "oficina--dm-5511", etapa: null }),
      }),
    );
    expect(r1.status).toBe(200);
    expect(exigirChat).toHaveBeenCalledWith({ usuario: { login: "ana" } }, "oficina--dm-5511");
    expect(limparEtapaOS).toHaveBeenCalledWith("oficina--dm-5511", { por: "ana", nota: undefined });

    vi.clearAllMocks();
    const r2 = await deleteAtendimentoOS(
      new Request("http://localhost/api/atendimento/os?chave=oficina--dm-5511", { method: "DELETE" }),
    );
    expect(r2.status).toBe(200);
    expect(exigirChat).toHaveBeenCalledWith({ usuario: { login: "ana" } }, "oficina--dm-5511");
    expect(limparEtapaOS).toHaveBeenCalledWith("oficina--dm-5511", { por: "ana", nota: undefined });
  });
});
