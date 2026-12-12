import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

// O núcleo lê os tokens de DATA_DIR/api-tokens.json na primeira chamada, então
// o diretório precisa existir ANTES do import do módulo.
const DIR = mkdtempSync(join(tmpdir(), "wac-api-"));
const TOKEN_LEITURA = "wac_teste_read";
const TOKEN_ESCRITA = "wac_teste_write";
const sha = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");

writeFileSync(
  join(DIR, "api-tokens.json"),
  JSON.stringify({
    tokens: [
      { id: "tk_r", nome: "leitura", hash: sha(TOKEN_LEITURA), escopos: ["read"], criadoEm: "" },
      { id: "tk_w", nome: "escrita", hash: sha(TOKEN_ESCRITA), escopos: ["read", "write"], criadoEm: "" },
      { id: "tk_x", nome: "morto", hash: sha("wac_revogado"), escopos: ["read"], criadoEm: "", revogadoEm: "2026-01-01" },
    ],
  }),
);
process.env.WAC_DATA_DIR = DIR;

type Modulo = typeof import("./api-v1");
let api: Modulo;
beforeAll(async () => {
  api = await import("./api-v1");
});

function req(token?: string, extra: Record<string, string> = {}, url = "https://x/api/v1/t") {
  const headers: Record<string, string> = { ...extra };
  if (token) headers.authorization = `Bearer ${token}`;
  return new Request(url, { method: "POST", headers, body: "{}" });
}

describe("autenticação", () => {
  it("sem token responde 401 com código estável", async () => {
    const h = api.rota("read", async () => api.respostaOk({ ok: true }));
    const res = await h(req());
    expect(res.status).toBe(401);
    expect((await res.json()).error.code).toBe("unauthorized");
  });

  it("token desconhecido é 401", async () => {
    const h = api.rota("read", async () => api.respostaOk({ ok: true }));
    expect((await h(req("wac_nao_existe"))).status).toBe(401);
  });

  it("token revogado não vale mais", async () => {
    const h = api.rota("read", async () => api.respostaOk({ ok: true }));
    expect((await h(req("wac_revogado"))).status).toBe(401);
  });

  it("token de leitura não escreve (403), token de escrita escreve", async () => {
    const escrita = api.rota("write", async () => api.respostaOk({ ok: true }));
    const negado = await escrita(req(TOKEN_LEITURA));
    expect(negado.status).toBe(403);
    expect((await negado.json()).error.code).toBe("forbidden");
    expect((await escrita(req(TOKEN_ESCRITA))).status).toBe(200);
  });

  it("escopo write também dá leitura", async () => {
    const leitura = api.rota("read", async () => api.respostaOk({ ok: true }));
    expect((await leitura(req(TOKEN_ESCRITA))).status).toBe(200);
  });
});

describe("idempotência de escrita", () => {
  it("mesma chave não executa o handler duas vezes", async () => {
    let execucoes = 0;
    const h = api.rota("write", async () => {
      execucoes += 1;
      return api.respostaOk({ execucoes });
    });
    const chave = { "idempotency-key": "k-1" };
    const primeira = await h(req(TOKEN_ESCRITA, chave));
    const segunda = await h(req(TOKEN_ESCRITA, chave));
    expect(execucoes).toBe(1);
    expect(segunda.headers.get("idempotent-replay")).toBe("true");
    expect((await segunda.json()).data.execucoes).toBe(1);
    expect((await primeira.json()).data.execucoes).toBe(1);
  });

  it("requisições concorrentes com a mesma chave executam o handler uma vez", async () => {
    let execucoes = 0;
    const h = api.rota("write", async () => {
      execucoes += 1;
      await new Promise((r) => setTimeout(r, 50));
      return api.respostaOk({ execucoes });
    });
    const chave = { "idempotency-key": "k-concorrente" };
    const [a, b] = await Promise.all([h(req(TOKEN_ESCRITA, chave)), h(req(TOKEN_ESCRITA, chave))]);
    expect(execucoes).toBe(1);
    const replays = [a, b].filter((r) => r.headers.get("idempotent-replay") === "true");
    expect(replays).toHaveLength(1);
    expect((await a.json()).data.execucoes).toBe(1);
    expect((await b.json()).data.execucoes).toBe(1);
  });

  it("espera estourada responde 409 e não executa em paralelo com o dono", async () => {
    vi.stubEnv("WAC_IDEMPOTENCIA_ESPERA_MS", "80");
    let execucoes = 0;
    let liberar!: () => void;
    const trava = new Promise<void>((r) => { liberar = r; });
    const h = api.rota("write", async () => {
      execucoes += 1;
      await trava;
      return api.respostaOk({ execucoes });
    });
    const chave = { "idempotency-key": "k-lenta" };
    const primeira = h(req(TOKEN_ESCRITA, chave));
    const segunda = await h(req(TOKEN_ESCRITA, chave));
    expect(segunda.status).toBe(409);
    expect((await segunda.json()).error.code).toBe("conflict");
    expect(execucoes).toBe(1);
    liberar();
    expect((await primeira).status).toBe(200);
    vi.unstubAllEnvs();
  });

  it("a mesma chave em caminho diferente executa de novo (escopo por rota)", async () => {
    let execucoes = 0;
    const h = api.rota("write", async () => {
      execucoes += 1;
      return api.respostaOk({ execucoes });
    });
    const chave = { "idempotency-key": "k-rotas" };
    await h(req(TOKEN_ESCRITA, chave, "https://x/api/v1/chats/a/messages"));
    await h(req(TOKEN_ESCRITA, chave, "https://x/api/v1/chats/b/messages"));
    const replay = await h(req(TOKEN_ESCRITA, chave, "https://x/api/v1/chats/a/messages"));
    expect(execucoes).toBe(2);
    expect(replay.headers.get("idempotent-replay")).toBe("true");
  });

  it("chaves diferentes executam de novo", async () => {
    let execucoes = 0;
    const h = api.rota("write", async () => {
      execucoes += 1;
      return api.respostaOk({ execucoes });
    });
    await h(req(TOKEN_ESCRITA, { "idempotency-key": "k-a" }));
    await h(req(TOKEN_ESCRITA, { "idempotency-key": "k-b" }));
    expect(execucoes).toBe(2);
  });
});

describe("erros e formato", () => {
  it("ErroApi vira o status certo, sem vazar stack", async () => {
    const h = api.rota("read", async () => {
      throw new api.ErroApi("not_found", "chat sumiu");
    });
    const res = await h(req(TOKEN_LEITURA));
    expect(res.status).toBe(404);
    const corpo = await res.json();
    expect(corpo).toEqual({ error: { code: "not_found", message: "chat sumiu" } });
  });

  it("erro inesperado vira 500 internal", async () => {
    const h = api.rota("read", async () => {
      throw new Error("boom");
    });
    const res = await h(req(TOKEN_LEITURA));
    expect(res.status).toBe(500);
    expect((await res.json()).error.code).toBe("internal");
  });

  it("sucesso usa envelope data", async () => {
    const h = api.rota("read", async () => api.respostaOk([1, 2]));
    expect((await (await h(req(TOKEN_LEITURA))).json()).data).toEqual([1, 2]);
  });
});

describe("CORS", () => {
  it("não devolve header para origem fora da allowlist", async () => {
    const h = api.rota("read", async () => api.respostaOk({}));
    const res = await h(req(TOKEN_LEITURA, { origin: "https://intruso.com" }));
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("devolve header para origem liberada", async () => {
    process.env.WAC_API_CORS_ORIGINS = "https://amigo.com";
    const h = api.rota("read", async () => api.respostaOk({}));
    const res = await h(req(TOKEN_LEITURA, { origin: "https://amigo.com" }));
    expect(res.headers.get("access-control-allow-origin")).toBe("https://amigo.com");
    delete process.env.WAC_API_CORS_ORIGINS;
  });
});

describe("validação", () => {
  it("slugValido aceita slug real e recusa travessia", () => {
    expect(api.slugValido("acme-parceria")).toBe(true);
    expect(api.slugValido("dm-000000000000")).toBe(true);
    for (const ruim of [".", "..", "__proto__", "constructor", "-x"]) expect(api.slugValido(ruim)).toBe(false);
    expect(api.slugValido("../../etc/passwd")).toBe(false);
    expect(api.slugValido("com espaço")).toBe(false);
    expect(api.slugValido("")).toBe(false);
  });

  it("hashDeToken é estável e não devolve o token", () => {
    expect(api.hashDeToken("abc")).toBe(api.hashDeToken("abc"));
    expect(api.hashDeToken("abc")).not.toContain("abc");
  });
});

describe("WAC_API_RATE_LIMIT", () => {
  it.each([
    [undefined, 120],
    ["", 120],
    ["   ", 120],
    ["abc", 120],
    ["10abc", 120],
    ["NaN", 120],
    ["Infinity", 120],
    ["0", 120],
    ["-5", 120],
    ["1.5", 120],
    ["10", 10],
    [" 7 ", 7],
    ["1", 1],
  ])("parseRateLimit(%j) = %i", (raw, esperado) => {
    expect(api.parseRateLimit(raw)).toBe(esperado);
  });

  const original = process.env.WAC_API_RATE_LIMIT;
  afterEach(() => {
    if (original === undefined) delete process.env.WAC_API_RATE_LIMIT;
    else process.env.WAC_API_RATE_LIMIT = original;
    vi.restoreAllMocks();
  });

  async function carregarComLimite(raw: string | undefined) {
    if (raw === undefined) delete process.env.WAC_API_RATE_LIMIT;
    else process.env.WAC_API_RATE_LIMIT = raw;
    vi.resetModules();
    const aviso = vi.spyOn(console, "warn").mockImplementation(() => {});
    const mod = await import("./api-v1");
    const h = mod.rota("read", async () => mod.respostaOk({ ok: true }));
    return { h, aviso };
  }

  it.each(["abc", "", "0", "-3"])(
    "valor inválido %j não derruba a API e avisa uma vez",
    async (raw) => {
      const { h, aviso } = await carregarComLimite(raw);
      for (let i = 0; i < 5; i++) {
        expect((await h(req(TOKEN_LEITURA))).status).toBe(200);
      }
      expect(aviso).toHaveBeenCalledTimes(1);
    },
  );

  it("valor válido é aplicado e a primeira requisição da janela conta", async () => {
    const { h, aviso } = await carregarComLimite("2");
    expect((await h(req(TOKEN_LEITURA))).status).toBe(200);
    expect((await h(req(TOKEN_LEITURA))).status).toBe(200);
    const bloqueada = await h(req(TOKEN_LEITURA));
    expect(bloqueada.status).toBe(429);
    expect(bloqueada.headers.get("retry-after")).toBeTruthy();
    expect(aviso).not.toHaveBeenCalled();
  });

  it("sem a variável usa 120 e não avisa", async () => {
    const { h, aviso } = await carregarComLimite(undefined);
    expect((await h(req(TOKEN_LEITURA))).status).toBe(200);
    expect(aviso).not.toHaveBeenCalled();
  });
});
