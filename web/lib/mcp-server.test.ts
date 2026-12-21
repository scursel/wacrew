import { spawn } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

// Smoke test do servidor MCP: sobe `web/mcp/server.ts` de verdade (stdio, via tsx),
// faz initialize + tools/list e confere a contagem de tools e o teto de 2 KB das
// `instructions` (o Claude Code trunca acima disso). Pega import ruim (ex.: alias "@/"
// que só quebra na hora de subir o MCP) e instructions grandes demais.

const RAIZ = resolve(__dirname, "..", "..");
const TSX = join(RAIZ, "node_modules", "tsx", "dist", "cli.mjs");
const SERVER = join(RAIZ, "web", "mcp", "server.ts");
const TOOLS_ESPERADAS = 35;
const LIMITE_INSTRUCTIONS = 2048;

const diretorios: string[] = [];
afterEach(async () => {
  while (diretorios.length) await rm(diretorios.pop()!, { recursive: true, force: true });
});

type Resposta = { id?: number; result?: any; error?: unknown };

/**
 * Sobe o servidor, faz initialize + tools/list e devolve as respostas. Com `chamar`, roda tools/call nela (id 3),
 * com os argumentos que `args` monta a partir do DATA_DIR temporário (que ele também pode preparar).
 */
async function subirServidor(
  env: Record<string, string>,
  chamar?: string,
  args?: (dataDir: string) => Promise<Record<string, unknown>> | Record<string, unknown>,
): Promise<{ init: Resposta; lista: Resposta; chamada?: Resposta }> {
  const dir = await mkdtemp(join(tmpdir(), "wac-mcp-smoke-"));
  diretorios.push(dir);
  const argumentos = args ? await args(dir) : {};
  const proc = spawn(process.execPath, [TSX, SERVER], {
    cwd: RAIZ,
    env: {
      ...process.env,
      WAC_DATA_DIR: dir,
      WAC_ORCA_RELAY: "0",
      // Zera a nuvem: o teste não pode herdar contas do .env de quem roda.
      WAC_CLOUD_URL: "",
      WAC_CLOUD_USER: "",
      WAC_CLOUD_PASS: "",
      WAC_CONTAS: "",
      WAC_CONTA_NOME: "",
      ...env,
    },
    stdio: ["pipe", "pipe", "pipe"],
  });

  const respostas = new Map<number, Resposta>();
  let buffer = "";
  proc.stdout.on("data", (chunk: Buffer) => {
    buffer += chunk.toString("utf8");
    let nl: number;
    while ((nl = buffer.indexOf("\n")) >= 0) {
      const linha = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      if (!linha) continue;
      try {
        const msg = JSON.parse(linha) as Resposta;
        if (typeof msg.id === "number") respostas.set(msg.id, msg);
      } catch {
        // ruído fora do protocolo: ignora
      }
    }
  });

  const esperar = async (id: number): Promise<Resposta> => {
    const limite = Date.now() + 20_000;
    while (!respostas.has(id)) {
      if (Date.now() > limite) throw new Error(`sem resposta ao pedido ${id}; stderr: ${erro}`);
      await new Promise((r) => setTimeout(r, 50));
    }
    return respostas.get(id)!;
  };
  let erro = "";
  proc.stderr.on("data", (chunk: Buffer) => {
    erro += chunk.toString("utf8");
  });

  try {
    const send = (msg: unknown) => proc.stdin.write(`${JSON.stringify(msg)}\n`);
    send({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2024-11-05",
        capabilities: {},
        clientInfo: { name: "smoke-test", version: "0.0.0" },
      },
    });
    const init = await esperar(1);
    send({ jsonrpc: "2.0", method: "notifications/initialized" });
send({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
    const lista = await esperar(2);
    if (!chamar) return { init, lista };
    send({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: chamar, arguments: argumentos } });
    const chamada = await esperar(3);
    return { init, lista, chamada };
  } finally {
    proc.kill();
  }
}

describe("servidor MCP (smoke)", () => {
  it("sobe, lista as tools e mantém as instructions até 2 KB com uma conta", async () => {
    const { init, lista } = await subirServidor({});
    const instructions: string = init.result?.instructions ?? "";
    expect(instructions.length).toBeGreaterThan(0);
    expect(lista.result?.tools).toHaveLength(TOOLS_ESPERADAS);
    expect(Buffer.byteLength(instructions, "utf8")).toBeLessThanOrEqual(LIMITE_INSTRUCTIONS);
    const tools = lista.result?.tools as Array<{ name: string; annotations?: Record<string, unknown> }>;
    const anot = (nome: string) => tools.find((t) => t.name === nome)?.annotations ?? {};
    // novidades avança o checkpoint (escreve) — não pode se dizer readOnly.
    expect(anot("novidades").readOnlyHint).not.toBe(true);
    // transcrever sem ids avança o lote a cada chamada — não é idempotente.
    expect(anot("transcrever").idempotentHint).not.toBe(true);
    // Envio ao cliente é destrutivo para o cliente MCP saber que deve confirmar.
    expect(anot("responder").destructiveHint).toBe(true);
    expect(anot("responder_midia").destructiveHint).toBe(true);
    expect(anot("agenda_apagar").destructiveHint).toBe(true);
    expect(anot("ler_mensagens").readOnlyHint).toBe(true);
  }, 60_000);

it("com a config de contas inválida e modo remoto pretendido, a tool falha nomeando WAC_CLOUD_URL (não conclui que não há conversas)", async () => {
    const { chamada } = await subirServidor({ WAC_CLOUD_URL: "painel.exemplo.com", WAC_MCP_REMOTE: "1" }, "listar_grupos");
    const resultado = (chamada?.result ?? {}) as { isError?: boolean; content?: Array<{ text?: string }> };
    expect(resultado.isError).toBe(true);
    expect(resultado.content?.[0]?.text).toContain("WAC_CLOUD_URL");
  }, 60_000);

  it("config de nuvem inválida sem modo remoto não trava as tools locais", async () => {
    const { chamada } = await subirServidor({ WAC_CLOUD_URL: "painel.exemplo.com" }, "listar_grupos");
    const resultado = (chamada?.result ?? {}) as { isError?: boolean; content?: Array<{ text?: string }> };
    expect(resultado.isError).not.toBe(true);
  }, 60_000);

  it("instructions com muitas contas lista só as primeiras e mantém o teto de 2 KB", async () => {
    const extras = ["conta-dois-aaaaaaaaaaaaaaaaaaaaaa", "conta-tres-bbbbbbbbbbbbbbbbbbbbbb", "conta-quatro-cccccccccccccccccccc", "conta-cinco-dddddddddddddddddddd"]
      .map((n) => `${n}=https://usuario:senha@x.example.com`).join(", ");
    const { init } = await subirServidor({
      WAC_CLOUD_URL: "https://painel.example.com",
      WAC_CLOUD_USER: "usuario",
      WAC_CLOUD_PASS: "senha",
      WAC_CONTAS: extras,
    });
    const instructions: string = init.result?.instructions ?? "";
    expect(instructions).toContain("5 WhatsApps");
    expect(instructions).toContain("e mais 2");
    expect(Buffer.byteLength(instructions, "utf8")).toBeLessThanOrEqual(LIMITE_INSTRUCTIONS);
  }, 60_000);

  it("mantém as instructions até 2 KB com duas contas", async () => {
    const { init, lista } = await subirServidor({
      WAC_CLOUD_URL: "https://painel.example.com",
      WAC_CLOUD_USER: "usuario",
      WAC_CLOUD_PASS: "senha",
      WAC_CONTAS: "pessoal=https://usuario:senha@pessoal.example.com",
    });
    const instructions: string = init.result?.instructions ?? "";
    expect(instructions).toContain("2 WhatsApps");
    expect(lista.result?.tools).toHaveLength(TOOLS_ESPERADAS);
    expect(Buffer.byteLength(instructions, "utf8")).toBeLessThanOrEqual(LIMITE_INSTRUCTIONS);
  }, 60_000);
});

describe("servidor MCP: caminhos de arquivo nas tools", () => {
  type Resultado = { isError?: boolean; content?: Array<{ text?: string }> };
  const resultado = (r?: Resposta): Resultado => (r?.result ?? {}) as Resultado;
  const textoDe = (r?: Resposta): string => (resultado(r).content ?? []).map((c) => c.text ?? "").join("\n");
  // Porta de controle sem ninguém ouvindo: se a validação deixar passar, o erro vira "fetch failed", não a recusa.
  const env = { WAC_CONTROL_PORT: "9" };

  async function comTokens(dir: string): Promise<void> {
    await writeFile(join(dir, "api-tokens.json"), '[{"token":"sintetico"}]');
  }

  for (const [rotulo, caminho] of [
    ["/etc/passwd", () => "/etc/passwd"],
    ["/proc/self/environ", () => "/proc/self/environ"],
    ["DATA_DIR/api-tokens.json", (dir: string) => join(dir, "api-tokens.json")],
    ["traversal com ..", (dir: string) => `${dir}/grupo-a/image/../../api-tokens.json`],
  ] as const) {
    it(`responder_midia recusa ${rotulo} antes de qualquer envio`, async () => {
      const { chamada } = await subirServidor(env, "responder_midia", async (dir) => {
        await comTokens(dir);
        return { grupo: "grupo-a", kind: "document", path: caminho(dir), fileName: "x.txt", operador_pediu: true };
      });
      expect(resultado(chamada).isError).toBe(true);
      expect(textoDe(chamada)).toMatch(/não é mídia/);
    }, 60_000);

    it(`editar_perfil recusa ${rotulo} como foto`, async () => {
      const { chamada } = await subirServidor(env, "editar_perfil", async (dir) => {
        await comTokens(dir);
        return { foto: caminho(dir) };
      });
      expect(resultado(chamada).isError).toBe(true);
      expect(textoDe(chamada)).toMatch(/não é mídia/);
    }, 60_000);
  }

  it("editar_perfil aceita mídia de chat dentro do DATA_DIR (segue para o coletor)", async () => {
    const { chamada } = await subirServidor(env, "editar_perfil", async (dir) => {
      await mkdir(join(dir, "grupo-a", "image"), { recursive: true });
      const foto = join(dir, "grupo-a", "image", "foto.jpg");
      await writeFile(foto, Buffer.from("jpg-sintetico"));
      return { foto };
    });
    // Sem coletor ouvindo o envio falha, mas a validação deixou passar.
    expect(textoDe(chamada)).not.toMatch(/não é mídia/);
  }, 60_000);

  it("ler_documento (regressão) recusa caminho fora do DATA_DIR", async () => {
    for (const mediaPath of ["/etc/passwd", "../../../etc/passwd"]) {
      const { chamada } = await subirServidor(env, "ler_documento", () => ({ grupo: "grupo-a", mediaPath }));
      expect(resultado(chamada).isError, mediaPath).toBe(true);
      expect(textoDe(chamada), mediaPath).toMatch(/fora de DATA_DIR/);
    }
  }, 60_000);
});
