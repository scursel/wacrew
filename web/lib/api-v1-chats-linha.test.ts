import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// API v1 multi-linha (item 14): lista/detalhe expõem `linha`/`chave`,
// aceitam filtro `?linha=` e resolvem a chave composta `<linha>--<slug>`.
let tmp: string;
let GET_LISTA: (req: Request) => Promise<Response>;
let GET_CHAT: (req: Request) => Promise<Response>;
let PATCH_CHAT: (req: Request) => Promise<Response>;
let jidDoSlug: (chaveOuSlug: string, linha?: string | null) => Promise<string | null>;

const TOKEN = "wac_teste_chats_linha";
const sha = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");
const SLUG = "grupo-x";
const CHAVE_OFICINA = `oficina--${SLUG}`;
const msg = (id: string, text: string, ts: string) =>
  `${JSON.stringify({ id, timestamp: ts, type: "text", text, group: "Grupo X", groupJid: "120363@g.us", sender: "5511888888888@s.whatsapp.net", fromMe: false })}\n`;

const req = (caminho: string, init: RequestInit = {}) =>
  new Request(`https://x/api/v1${caminho}`, {
    ...init,
    headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json", ...(init.headers ?? {}) },
  });

beforeAll(async () => {
  tmp = await mkdtemp(join(tmpdir(), "wac-api-chats-linha-"));
  const data = join(tmp, "data");
  const oficina = join(data, "linhas", "oficina");
  await mkdir(join(data, SLUG), { recursive: true });
  await mkdir(join(oficina, SLUG), { recursive: true });

  await writeFile(
    join(data, "api-tokens.json"),
    JSON.stringify({
      tokens: [{ id: "tk_rw", nome: "teste", hash: sha(TOKEN), escopos: ["read", "write"], criadoEm: "" }],
    }),
  );
  await writeFile(
    join(data, ".linhas.json"),
    JSON.stringify({
      versao: 1,
      linhas: [
        { id: "principal", rotulo: "Principal", cor: "accent", ultimos4: "1111", controlPort: 4310, dataDir: ".", authDir: "../auth", groupsConfig: "../groups.config.json", padrao: true, ativa: true },
        { id: "oficina", rotulo: "Oficina", cor: "warn", ultimos4: "2222", controlPort: 4311, dataDir: "linhas/oficina", authDir: "../auth/oficina", groupsConfig: "../groups-oficina.config.json", padrao: false, ativa: true },
      ],
    }),
  );
  await writeFile(
    join(tmp, "groups.config.json"),
    JSON.stringify([{ id: "111@g.us", name: "Grupo X", watch: true, slug: SLUG }]),
  );
  await writeFile(
    join(tmp, "groups-oficina.config.json"),
    JSON.stringify([{ id: "222@g.us", name: "Grupo X", watch: true, slug: SLUG }]),
  );
  await writeFile(join(data, SLUG, "messages.jsonl"), msg("p1", "oi da principal", "2026-10-08T12:00:00Z"));
  await writeFile(join(oficina, SLUG, "messages.jsonl"), msg("o1", "oi da oficina", "2026-10-08T12:02:00Z"));

  process.env.WAC_DATA_DIR = data;
  const api = await import("./api-v1");
  const lista = await import("../app/api/v1/chats/route");
  const chat = await import("../app/api/v1/chats/[slug]/route");
  jidDoSlug = api.jidDoSlug;
  GET_LISTA = lista.GET as unknown as (req: Request) => Promise<Response>;
  GET_CHAT = chat.GET as unknown as (req: Request) => Promise<Response>;
  PATCH_CHAT = chat.PATCH as unknown as (req: Request) => Promise<Response>;
});

afterAll(async () => {
  await rm(tmp, { recursive: true, force: true });
});

describe("GET /chats multi-linha", () => {
  it("traz linha e chave em cada item e distingue slugs iguais", async () => {
    const res = await GET_LISTA(req("/chats"));
    expect(res.status).toBe(200);
    const { data } = (await res.json()) as { data: Array<Record<string, unknown>> };
    const doGrupo = data.filter((g) => g.slug === SLUG);
    expect(doGrupo).toHaveLength(2);
    expect(doGrupo.map((g) => g.linha).sort()).toEqual(["oficina", "principal"]);
    expect(doGrupo.map((g) => g.chave).sort()).toEqual([SLUG, CHAVE_OFICINA]);
    const oficina = doGrupo.find((g) => g.linha === "oficina")!;
    expect(oficina.jid).toBe("222@g.us");
    const principal = doGrupo.find((g) => g.linha === "principal")!;
    expect(principal.jid).toBe("111@g.us");
  });

  it("?linha=oficina filtra só os chats daquela linha", async () => {
    const res = await GET_LISTA(req("/chats?linha=oficina"));
    expect(res.status).toBe(200);
    const { data } = (await res.json()) as { data: Array<Record<string, unknown>> };
    expect(data.length).toBeGreaterThan(0);
    expect(data.every((g) => g.linha === "oficina")).toBe(true);
    expect(data.map((g) => g.chave)).toContain(CHAVE_OFICINA);
  });
});

describe("GET/PATCH /chats/{slug} com chave composta e ?linha=", () => {
  it("chave composta resolve (não 404) e usa a config/JID da linha", async () => {
    const res = await GET_CHAT(req(`/chats/${CHAVE_OFICINA}`));
    expect(res.status).toBe(200);
    const { data } = (await res.json()) as { data: Record<string, unknown> };
    expect(data.slug).toBe(SLUG);
    expect(data.linha).toBe("oficina");
    expect(data.chave).toBe(CHAVE_OFICINA);
    expect(data.jid).toBe("222@g.us");
    expect(data.messageCount).toBe(1);
  });

  it("slug puro com ?linha=oficina resolve a conversa da oficina", async () => {
    const res = await GET_CHAT(req(`/chats/${SLUG}?linha=oficina`));
    expect(res.status).toBe(200);
    const { data } = (await res.json()) as { data: Record<string, unknown> };
    expect(data.linha).toBe("oficina");
    expect(data.chave).toBe(CHAVE_OFICINA);
    expect(data.jid).toBe("222@g.us");
  });

  it("slug puro sem ?linha= continua na linha padrão", async () => {
    const res = await GET_CHAT(req(`/chats/${SLUG}`));
    expect(res.status).toBe(200);
    const { data } = (await res.json()) as { data: Record<string, unknown> };
    expect(data.linha).toBe("principal");
    expect(data.chave).toBe(SLUG);
    expect(data.jid).toBe("111@g.us");
  });

  it("PATCH na chave composta grava na chave da linha e o GET devolve", async () => {
    const patch = await PATCH_CHAT(
      req(`/chats/${CHAVE_OFICINA}`, { method: "PATCH", body: JSON.stringify({ note: "nota oficina" }) }),
    );
    expect(patch.status).toBe(200);
    const get = await GET_CHAT(req(`/chats/${CHAVE_OFICINA}`));
    const { data } = (await get.json()) as { data: { triage: { note: string | null } } };
    expect(data.triage.note).toBe("nota oficina");
  });

  it("PATCH rejeita resolvedAt que não é data ISO válida sem mutar nada", async () => {
    const patch = await PATCH_CHAT(
      req(`/chats/${SLUG}`, {
        method: "PATCH",
        body: JSON.stringify({ note: "não deve gravar", resolvedAt: "não-é-data" }),
      }),
    );
    expect(patch.status).toBe(400);
    const { data } = (await (await GET_CHAT(req(`/chats/${SLUG}`))).json()) as {
      data: { triage: { note: string | null; resolvedAt: string | null } };
    };
    expect(data.triage.note).toBeNull();
    expect(data.triage.resolvedAt).toBeNull();
  });

  it("PATCH rejeita resolvedAt não-ISO (Date.parse aceitaria 'Dec 22 2026')", async () => {
    const patch = await PATCH_CHAT(
      req(`/chats/${SLUG}`, {
        method: "PATCH",
        body: JSON.stringify({ resolvedAt: "Dec 22 2026" }),
      }),
    );
    expect(patch.status).toBe(400);
    const soData = await PATCH_CHAT(
      req(`/chats/${SLUG}`, { method: "PATCH", body: JSON.stringify({ resolvedAt: "2026-10-08" }) }),
    );
    expect(soData.status).toBe(200);
  });

  it("PATCH com resolvedAt vazio reabre o chat (remove a resolução)", async () => {
    const marca = await PATCH_CHAT(
      req(`/chats/${SLUG}`, {
        method: "PATCH",
        body: JSON.stringify({ resolvedAt: "2026-10-08T12:30:00Z" }),
      }),
    );
    expect(marca.status).toBe(200);
    const marcado = (await marca.json()) as { data: { triage: { resolvedAt: string | null } } };
    expect(marcado.data.triage.resolvedAt).toBe("2026-10-08T12:30:00Z");

    const reabre = await PATCH_CHAT(
      req(`/chats/${SLUG}`, { method: "PATCH", body: JSON.stringify({ resolvedAt: "" }) }),
    );
    expect(reabre.status).toBe(200);
    const { data } = (await reabre.json()) as { data: { triage: { resolvedAt: string | null } } };
    expect(data.triage.resolvedAt).toBeNull();
  });
});

describe("jidDoSlug propaga a linha explícita", () => {
  it("slug puro + linha=oficina usa o groups.config da oficina", async () => {
    expect(await jidDoSlug(SLUG, "oficina")).toBe("222@g.us");
  });

  it("chave composta usa a linha da própria chave", async () => {
    expect(await jidDoSlug(CHAVE_OFICINA)).toBe("222@g.us");
  });
});
