import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  assinarPayloadWebhook,
  dispararWebhook,
  lerWebhooks,
  removerWebhook,
  salvarWebhook,
} from "./webhooks";

describe("webhooks", () => {
  let dir = "";

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "wac-wh-"));
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  it("gera assinatura HMAC-SHA256 determinística e valida URL", async () => {
    expect(assinarPayloadWebhook('{"ok":true}', "segredo")).toMatch(/^sha256=[a-f0-9]{64}$/);
    await expect(
      salvarWebhook({ nome: "Inv", url: "ftp://exemplo.com/hook", eventos: ["message.sent"], ativo: true }, dir),
    ).rejects.toThrow();

    await expect(
      salvarWebhook({ nome: "Loop", url: "https://127.0.0.1/hook", eventos: ["message.sent"], ativo: true }, dir),
    ).rejects.toThrow();
    await expect(
      salvarWebhook({ nome: "V6", url: "https://[::1]/hook", eventos: ["message.sent"], ativo: true }, dir),
    ).rejects.toThrow();

    const wh = await salvarWebhook(
      { nome: "n8n", url: "https://n8n.exemplo.com/hook", secret: "abc", eventos: ["conversation.resolved"], ativo: true },
      dir,
    );
    expect(await lerWebhooks(dir)).toHaveLength(1);

    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("ok", { status: 200 }));
    const res = await dispararWebhook("conversation.resolved", { slug: "cliente-1" }, dir);
    expect(res).toEqual({ enviados: 1, ok: 1 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [, init] = fetchMock.mock.calls[0]!;
    expect((init?.headers as Record<string, string>)["X-Wacrew-Signature-256"]).toMatch(/^sha256=/);

    expect(await removerWebhook(wh.id, dir)).toBe(true);
  });
});

describe("webhooks — WAC_WEBHOOKS_FILE", () => {
  let panel = "";
  let linha = "";

  beforeEach(async () => {
    panel = await mkdtemp(join(tmpdir(), "wac-wh-panel-"));
    linha = join(panel, "linhas", "oficina");
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    if (panel) await rm(panel, { recursive: true, force: true });
  });

  it("grava e lê no arquivo de WAC_WEBHOOKS_FILE da raiz do painel", async () => {
    const arquivo = join(panel, ".webhooks.json");
    vi.stubEnv("WAC_WEBHOOKS_FILE", arquivo);
    const wh = await salvarWebhook(
      { nome: "n8n", url: "https://n8n.exemplo.com/hook", secret: "abc", eventos: ["message.received"], ativo: true },
      linha,
    );
    expect(await lerWebhooks(linha)).toEqual([wh]);
    expect(await lerWebhooks()).toEqual([wh]);
  });

  it("sem WAC_WEBHOOKS_FILE usa data/.webhooks.json do dataDir", async () => {
    vi.stubEnv("WAC_WEBHOOKS_FILE", "");
    await salvarWebhook(
      { nome: "n8n", url: "https://n8n.exemplo.com/hook", secret: "abc", eventos: ["message.received"], ativo: true },
      linha,
    );
    expect(await lerWebhooks(linha)).toHaveLength(1);
    expect(await lerWebhooks(panel)).toHaveLength(0);
  });
});
