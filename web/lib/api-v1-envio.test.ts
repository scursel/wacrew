import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

// Rota POST /api/v1/chats/{slug}/messages: erro do coletor 4xx vira invalid_request.
const DIR = mkdtempSync(join(tmpdir(), "wac-api-envio-"));
const TOKEN_ESCRITA = "wac_teste_write_envio";
const sha = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");

writeFileSync(
  join(DIR, "api-tokens.json"),
  JSON.stringify({
    tokens: [
      { id: "tk_w", nome: "escrita", hash: sha(TOKEN_ESCRITA), escopos: ["read", "write"], criadoEm: "" },
    ],
  }),
);
process.env.WAC_DATA_DIR = DIR;
process.env.WAC_MCP_REMOTE = "0";
process.env.WAC_CLOUD_URL = "";

// dm-<dígitos> resolve o JID sem ler o arquivo de grupos.
const SLUG = "dm-551199999999";
const URL_MSG = `https://x/api/v1/chats/${SLUG}/messages`;

type Rota = (req: Request) => Promise<Response>;
let post: Rota;
beforeAll(async () => {
  const mod = await import("../app/api/v1/chats/[slug]/messages/route");
  post = mod.POST as unknown as Rota;
});

afterEach(() => {
  vi.restoreAllMocks();
});

function envio(corpo: unknown) {
  return new Request(URL_MSG, {
    method: "POST",
    headers: { authorization: `Bearer ${TOKEN_ESCRITA}`, "content-type": "application/json" },
    body: JSON.stringify(corpo),
  });
}

/** Coletor local: responde `status` para /send e /send-media-url. */
function coletorResponde(status: number, error: string) {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
    new Response(JSON.stringify({ ok: false, error }), {
      status,
      headers: { "content-type": "application/json" },
    }),
  );
}

describe("POST /messages: recusa do coletor", () => {
  it("mídia com kind inválido vira 400 invalid_request", async () => {
    coletorResponde(400, "tipo de mídia não suportado: foo");
    const res = await post(envio({ media: { url: "https://exemplo.com/a.bin", kind: "foo" } }));
    expect(res.status).toBe(400);
    const corpo = await res.json();
    expect(corpo.error.code).toBe("invalid_request");
    expect(corpo.error.message).toContain("tipo de mídia não suportado");
  });

  it("texto recusado pelo coletor vira 400 invalid_request", async () => {
    coletorResponde(400, "texto recusado");
    const res = await post(envio({ text: "oi" }));
    expect(res.status).toBe(400);
    const corpo = await res.json();
    expect(corpo.error.code).toBe("invalid_request");
    expect(corpo.error.message).toBe("texto recusado");
  });

  it("falha 5xx do coletor continua internal", async () => {
    coletorResponde(503, "coletor fora do ar");
    const res = await post(envio({ text: "oi" }));
    expect(res.status).toBe(500);
    expect((await res.json()).error.code).toBe("internal");
  });
});

describe("POST /messages: entrega humanizada devolve o ticket", () => {
  it("repassa ticket, startsInSeconds e typingSeconds do coletor", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
      new Response(
        JSON.stringify({ ok: true, ticket: "tk_envio_1", previsao_s: 42, duracao_s: 7, estado: "agendado" }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );
    const res = await post(envio({ text: "oi" }));
    expect(res.status).toBe(200);
    const corpo = await res.json();
    expect(corpo.data.sent).toBe("text");
    expect(corpo.data.ticket).toBe("tk_envio_1");
    expect(corpo.data.startsInSeconds).toBe(42);
    expect(corpo.data.typingSeconds).toBe(7);
  });
});
