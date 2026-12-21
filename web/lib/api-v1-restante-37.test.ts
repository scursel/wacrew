import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

// Item 37: v1 messages/events resolvem chave composta + ?linha=, PATCH valida
// o corpo inteiro antes de mutar, reação resolve fromMe/participant do histórico
// e data-source local tem timeout + teto de mídia no MCP.
let tmp: string;
let GET_MSGS: (req: Request) => Promise<Response>;
let POST_MSGS: (req: Request) => Promise<Response>;
let PATCH_CHAT: (req: Request) => Promise<Response>;
let GET_CHAT: (req: Request) => Promise<Response>;
let PUT_REACTION: (req: Request) => Promise<Response>;
let GET_EVENTS: (req: Request) => Promise<Response>;

const TOKEN = "wac_teste_item37";
const sha = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");
const SLUG = "grupo-x";
const CHAVE_OFICINA = `oficina--${SLUG}`;
const msg = (id: string, text: string, ts: string, extra: Record<string, unknown> = {}) =>
  `${JSON.stringify({ id, timestamp: ts, type: "text", text, group: "Grupo X", groupJid: "120363@g.us", sender: "5511888888888@s.whatsapp.net", fromMe: false, ...extra })}\n`;

const req = (caminho: string, init: RequestInit = {}) =>
  new Request(`https://x/api/v1${caminho}`, {
    ...init,
    headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json", ...(init.headers ?? {}) },
  });

beforeAll(async () => {
  tmp = await mkdtemp(join(tmpdir(), "wac-api-37-"));
  const data = join(tmp, "data");
  const oficina = join(data, "linhas", "oficina");
  await mkdir(join(data, SLUG), { recursive: true });
  await mkdir(join(oficina, SLUG), { recursive: true });
  await writeFile(join(data, "api-tokens.json"), JSON.stringify({
    tokens: [{ id: "tk_rw", nome: "teste", hash: sha(TOKEN), escopos: ["read", "write"], criadoEm: "" }],
  }));
  await writeFile(join(data, ".linhas.json"), JSON.stringify({
    versao: 1,
    linhas: [
      { id: "principal", rotulo: "Principal", cor: "accent", ultimos4: "1111", controlPort: 4310, dataDir: ".", authDir: "../auth", groupsConfig: "../groups.config.json", padrao: true, ativa: true },
      { id: "oficina", rotulo: "Oficina", cor: "warn", ultimos4: "2222", controlPort: 4311, dataDir: "linhas/oficina", authDir: "../auth/oficina", groupsConfig: "../groups-oficina.config.json", padrao: false, ativa: true },
    ],
  }));
  await writeFile(join(tmp, "groups.config.json"), JSON.stringify([{ id: "111@g.us", name: "Grupo X", watch: true, slug: SLUG }]));
  await writeFile(join(tmp, "groups-oficina.config.json"), JSON.stringify([{ id: "222@g.us", name: "Grupo X", watch: true, slug: SLUG }]));
  await writeFile(join(data, SLUG, "messages.jsonl"), msg("p1", "oi da principal", "2026-10-08T12:00:00Z"));
  await writeFile(join(oficina, SLUG, "messages.jsonl"),
    msg("o1", "oi da oficina", "2026-10-08T12:02:00Z", { sender: "5511777777777@s.whatsapp.net", fromMe: false }) +
    msg("o2", "minha da oficina", "2026-10-08T12:03:00Z", { fromMe: true }));

  process.env.WAC_DATA_DIR = data;
  const msgs = await import("../app/api/v1/chats/[slug]/messages/route");
  const chat = await import("../app/api/v1/chats/[slug]/route");
  const reaction = await import("../app/api/v1/messages/[id]/reaction/route");
  const events = await import("../app/api/v1/chats/[slug]/events/route");
  GET_MSGS = msgs.GET as unknown as (req: Request) => Promise<Response>;
  POST_MSGS = msgs.POST as unknown as (req: Request) => Promise<Response>;
  PATCH_CHAT = chat.PATCH as unknown as (req: Request) => Promise<Response>;
  GET_CHAT = chat.GET as unknown as (req: Request) => Promise<Response>;
  PUT_REACTION = reaction.PUT as unknown as (req: Request) => Promise<Response>;
  GET_EVENTS = events.GET as unknown as (req: Request) => Promise<Response>;
});

afterEach(() => {
  vi.restoreAllMocks();
});

afterAll(async () => {
  await rm(tmp, { recursive: true, force: true });
});

describe("GET /chats/{slug}/messages resolve chave composta e ?linha=", () => {
  it("chave composta lê a linha da oficina", async () => {
    const res = await GET_MSGS(req(`/chats/${CHAVE_OFICINA}/messages`));
    expect(res.status).toBe(200);
    const { data } = (await res.json()) as { data: Array<{ id: string }> };
    expect(data.map((m) => m.id)).toEqual(["o1", "o2"]);
  });

  it("slug puro com ?linha=oficina lê a oficina", async () => {
    const res = await GET_MSGS(req(`/chats/${SLUG}/messages?linha=oficina`));
    const { data } = (await res.json()) as { data: Array<{ id: string }> };
    expect(data.map((m) => m.id)).toEqual(["o1", "o2"]);
  });

  it("slug puro sem ?linha= fica na principal", async () => {
    const res = await GET_MSGS(req(`/chats/${SLUG}/messages`));
    const { data } = (await res.json()) as { data: Array<{ id: string }> };
    expect(data.map((m) => m.id)).toEqual(["p1"]);
  });
});

describe("POST /chats/{slug}/messages resolve ?linha= e reporta JID corrigido", () => {
  it("chave composta envia para o JID da linha e devolve troca de JID", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ ok: true, jid: "222000@g.us", jid_corrigido_de: "222@g.us" }), {
        status: 200, headers: { "content-type": "application/json" },
      }),
    );
    const res = await POST_MSGS(req(`/chats/${CHAVE_OFICINA}/messages`, {
      method: "POST", body: JSON.stringify({ text: "oi" }),
    }));
    expect(res.status).toBe(200);
    const { data } = (await res.json()) as { data: Record<string, unknown> };
    expect(data.jid).toBe("222000@g.us");
    expect(data.jidCorrigidoDe).toBe("222@g.us");
    expect(data.linha).toBe("oficina");
    const [, init] = fetchSpy.mock.calls[0]!;
    expect(JSON.parse((init as RequestInit).body as string)).toMatchObject({ jid: "222@g.us", slug: SLUG });
    fetchSpy.mockRestore();
  });
});

describe("PATCH /chats/{slug} valida o corpo inteiro antes de mutar", () => {
  it("campo inválido não aplica os outros", async () => {
    const res = await PATCH_CHAT(req(`/chats/${CHAVE_OFICINA}`, {
      method: "PATCH",
      body: JSON.stringify({ note: "nao pode gravar", mode: "invalido" }),
    }));
    expect(res.status).toBe(400);
    const get = await GET_CHAT(req(`/chats/${CHAVE_OFICINA}`));
    const { data } = (await get.json()) as { data: { triage: { note: string | null } } };
    expect(data.triage.note).toBeNull();
  });

  it("tags inválidas não aplicam note", async () => {
    const res = await PATCH_CHAT(req(`/chats/${CHAVE_OFICINA}`, {
      method: "PATCH",
      body: JSON.stringify({ note: "nao pode gravar", tags: "x" }),
    }));
    expect(res.status).toBe(400);
    const get = await GET_CHAT(req(`/chats/${CHAVE_OFICINA}`));
    const { data } = (await get.json()) as { data: { triage: { note: string | null } } };
    expect(data.triage.note).toBeNull();
  });
});

describe("PUT /messages/{id}/reaction resolve fromMe/participant do histórico", () => {
  it("mensagem recebida manda participant do sender e fromMe false", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ ok: true }), { status: 200 }),
    );
    const res = await PUT_REACTION(req("/messages/o1/reaction", {
      method: "PUT",
      body: JSON.stringify({ chat: CHAVE_OFICINA, emoji: "👍" }),
    }));
    expect(res.status).toBe(200);
    const body = JSON.parse((fetchSpy.mock.calls[0]![1] as RequestInit).body as string);
    expect(body).toMatchObject({ jid: "222@g.us", msgId: "o1", participant: "5511777777777@s.whatsapp.net", fromMe: false });
    fetchSpy.mockRestore();
  });

  it("mensagem própria manda fromMe true sem participant", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ ok: true }), { status: 200 }),
    );
    const res = await PUT_REACTION(req("/messages/o2/reaction", {
      method: "PUT",
      body: JSON.stringify({ chat: CHAVE_OFICINA, emoji: "👍" }),
    }));
    expect(res.status).toBe(200);
    const body = JSON.parse((fetchSpy.mock.calls[0]![1] as RequestInit).body as string);
    expect(body.fromMe).toBe(true);
    expect(body.participant).toBeUndefined();
    fetchSpy.mockRestore();
  });

  it("mensagem inexistente devolve 404 em vez de mandar key incompleta", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const res = await PUT_REACTION(req("/messages/zzz/reaction", {
      method: "PUT",
      body: JSON.stringify({ chat: CHAVE_OFICINA, emoji: "👍" }),
    }));
    expect(res.status).toBe(404);
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
});

describe("GET /chats/{slug}/events resolve chave composta / ?linha=", () => {
  it("chave composta abre o stream da conversa da linha", async () => {
    const ac = new AbortController();
    const reqEvents = req(`/chats/${CHAVE_OFICINA}/events`, { signal: ac.signal });
    const res = await GET_EVENTS(reqEvents);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    ac.abort();
  });

  it("?linha= desconhecida devolve 400 em vez de cair na principal", async () => {
    const res = await GET_EVENTS(req(`/chats/${SLUG}/events?linha=nao-existe`));
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("invalid_request");
  });
});
