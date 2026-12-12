import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { somarMinutosUteis, type ExpedienteWebConfig } from "./expediente-comum";
import {
  criarRegistroOrcamento,
  lerOrcamentos,
  registroAtual,
  transicionarRegistroOrcamento,
} from "./orcamentos";
import {
  estadoInicialFollowup,
  podeTransicionar,
  reconciliarSemRetorno,
  statusEfetivo,
  transicionarStatus,
  type OrcamentoRegistro,
} from "./orcamento-status";

const AGORA = "2026-12-14T14:00:00.000Z";

function reg(status: OrcamentoRegistro["status"] = "enviado"): OrcamentoRegistro {
  return {
    id: "r1",
    chave: "dm-5511",
    status,
    criadoEm: "2026-12-14T12:00:00.000Z",
    atualizadoEm: "2026-12-14T12:00:00.000Z",
    enviadoPor: "@dono",
    historico: [{ em: "2026-12-14T12:00:00.000Z", para: "enviado", por: "@dono" }],
    followups: {},
  };
}

describe("transições de status do orçamento", () => {
  it("válidas: enviado→aprovado/recusado/sem_retorno e sem_retorno→aprovado/recusado, com histórico", () => {
    const a = transicionarStatus(reg(), "aprovado", { por: "ana", agoraIso: AGORA });
    expect(a.status).toBe("aprovado");
    expect(a.historico).toHaveLength(2);
    expect(a.historico[1]).toMatchObject({ de: "enviado", para: "aprovado", por: "ana" });

    const s = transicionarStatus(reg(), "sem_retorno", { por: "sistema", agoraIso: AGORA });
    const r = transicionarStatus(s, "recusado", { por: "@dono", motivo: "preço", agoraIso: AGORA });
    expect(r).toMatchObject({ status: "recusado", motivoRecusa: "preço" });
  });

  it("inválidas recusadas: terminal sem correção, mesma origem/destino e enviado de volta", () => {
    expect(podeTransicionar("aprovado", "recusado")).toBe(false);
    expect(podeTransicionar("recusado", "aprovado")).toBe(false);
    expect(podeTransicionar("enviado", "enviado")).toBe(false);
    expect(podeTransicionar("aprovado", "enviado")).toBe(false);
    expect(() =>
      transicionarStatus(reg("aprovado"), "recusado", { por: "ana", agoraIso: AGORA }),
    ).toThrow(/não dá para passar/);
    // Correction by dono is allowed and registered.
    const corrigido = transicionarStatus(reg("aprovado"), "recusado", {
      por: "@dono",
      agoraIso: AGORA,
      correcaoDono: true,
    });
    expect(corrigido.status).toBe("recusado");
    expect(corrigido.historico.at(-1)).toMatchObject({ de: "aprovado", para: "recusado", por: "@dono" });
  });

  it("sem_retorno automático só depois que o h48 saiu, e nunca com resposta do cliente", () => {
    expect(statusEfetivo(reg("enviado"), false)).toBe("enviado");
    expect(reconciliarSemRetorno(reg("enviado"), false, AGORA)).toBeNull();
    const rec = reconciliarSemRetorno(reg("enviado"), true, AGORA);
    expect(rec).toMatchObject({ status: "sem_retorno" });
    expect(rec?.historico.at(-1)).toMatchObject({ para: "sem_retorno", por: "sistema" });

    const respondeu = { ...reg("enviado"), followups: { respostasClienteEm: AGORA } };
    expect(statusEfetivo(respondeu, true)).toBe("enviado");
    expect(reconciliarSemRetorno({ ...reg("aprovado") }, true, AGORA)).toBeNull();
  });

  it("follow-up nunca sai sozinho no modo confirmar", () => {
    expect(estadoInicialFollowup(true)).toBe("agendada");
    expect(estadoInicialFollowup(false)).toBe("aguardando_aprovacao");
  });
});

describe("somarMinutosUteis (24h/48h úteis)", () => {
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

  it("segunda 08h + 10h úteis = segunda 18h; +24h úteis = quarta 12h", () => {
    const seg8 = new Date("2026-12-14T11:00:00Z"); // 08:00 Brasília (segunda)
    expect(somarMinutosUteis(seg8, 600, cfg).toISOString()).toBe("2026-12-14T21:00:00.000Z");
    expect(somarMinutosUteis(seg8, 1440, cfg).toISOString()).toBe("2026-12-16T15:00:00.000Z");
  });

  it("fora do horário começa a contar na próxima abertura; fim de semana é pulado", () => {
    const sex17 = new Date("2026-12-18T20:00:00Z"); // sex 17:00 Brasília
    // 120 min úteis: 60 até 18h de sexta + 60 segunda 08→09h
    expect(somarMinutosUteis(sex17, 120, cfg).toISOString()).toBe("2026-12-21T12:00:00.000Z");
  });

  it("sem expediente ativo, soma corrida", () => {
    const t = new Date("2026-12-14T11:00:00Z");
    expect(somarMinutosUteis(t, 1440, { ...cfg, ativo: false }).getTime()).toBe(t.getTime() + 1440 * 60_000);
    expect(somarMinutosUteis(t, 1440, null).getTime()).toBe(t.getTime() + 1440 * 60_000);
  });
});

describe("store de registros (.orcamentos.json)", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "wac-orc-"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("arquivo legado lê com registros/config vazios; criar + transicionar persiste", async () => {
    const vazio = await lerOrcamentos(dir);
    expect(vazio.registros).toEqual({});
    expect(vazio.config).toEqual({});

    const criado = await criarRegistroOrcamento(
      "dm-5511",
      { por: "ana", totalCentavos: 18900, itens: [{ descricao: "Pastilha", qtd: 1, valorCentavos: 18900 }] },
      dir,
    );
    expect(criado).toMatchObject({ chave: "dm-5511", status: "enviado", totalCentavos: 18900 });

    const depois = await transicionarRegistroOrcamento("dm-5511", "recusado", {
      por: "ana",
      motivo: "preço",
      agoraIso: AGORA,
    }, dir);
    expect(depois).toMatchObject({ id: criado.id, status: "recusado", motivoRecusa: "preço" });

    const relido = await lerOrcamentos(dir);
    expect(registroAtual(relido, "dm-5511")?.status).toBe("recusado");
    // Transição inválida a partir do terminal falha sem sujar o store.
    await expect(
      transicionarRegistroOrcamento("dm-5511", "aprovado", { por: "ana", agoraIso: AGORA }, dir),
    ).rejects.toThrow(/não dá para passar/);
    expect(registroAtual(await lerOrcamentos(dir), "dm-5511")?.status).toBe("recusado");
  });
});
