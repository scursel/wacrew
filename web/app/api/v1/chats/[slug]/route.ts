import { NextResponse } from "next/server";
import {
  corpoJson,
  ErroApi,
  jidDoSlug,
  preflight,
  respostaOk,
  resolverConversa,
  rota,
  slugValido,
} from "@/lib/api-v1";
import { countGroupMessages, listGroups } from "@/lib/data";
import {
  dsSetAutonomo,
  dsSetEtiquetas,
  dsSetMuted,
  dsSetNote,
  dsSetResolved,
  dsTriage,
} from "@/lib/data-source";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function slugDaUrl(req: Request): string {
  const partes = new URL(req.url).pathname.split("/").filter(Boolean);
  const slug = decodeURIComponent(partes[partes.length - 1] ?? "");
  if (!slugValido(slug)) throw new ErroApi("invalid_request", "slug inválido");
  return slug;
}

/** Chave/slug do path + `?linha=` resolvidos para a chave canônica da conversa. */
function conversaDaUrl(req: Request): { linha: string; slug: string; chave: string } {
  return resolverConversa(slugDaUrl(req), new URL(req.url).searchParams.get("linha"));
}

/** Estado de triagem do chat, na forma exposta pela API v1. */
async function triagemDoChat(chave: string) {
  const triagem = await dsTriage();
  return {
    triage: {
      mode: triagem.autonomo?.[chave] === true ? "autonomous" : "confirm",
      muted: triagem.muted?.[chave] === true,
      resolvedAt: triagem.resolved?.[chave] ?? null,
      note: triagem.notes?.[chave] ?? null,
      tags: triagem.etiquetas?.[chave] ?? [],
    },
  };
}

/** Detalhe do chat: identidade, contagem e o estado de triagem atual. */
export const GET = rota("read", async ({ req }) => {
  const { linha, slug, chave } = conversaDaUrl(req);
  const grupo = (await listGroups()).find((g) => (g.linha ?? linha) === linha && g.slug === slug);
  if (!grupo) throw new ErroApi("not_found", `chat "${chave}" não encontrado`);
  return respostaOk({
    slug: grupo.slug,
    linha,
    chave,
    name: grupo.name,
    jid: await jidDoSlug(chave),
    messageCount: await countGroupMessages(chave),
    lastTimestamp: grupo.lastTimestamp,
    ...(await triagemDoChat(chave)),
  });
});

const RE_DATA_ISO =
  /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;

function dataIsoValida(valor: string): boolean {
  return RE_DATA_ISO.test(valor) && !Number.isNaN(Date.parse(valor));
}

interface CorpoTriagem {
  mode?: "confirm" | "autonomous";
  muted?: boolean;
  resolvedAt?: string;
  note?: string;
  tags?: string[];
}

/**
 * Atualiza a triagem do chat. Campos ausentes ficam como estão — é PATCH,
 * não substituição.
 */
export const PATCH = rota("write", async ({ req }) => {
  const { linha, slug, chave } = conversaDaUrl(req);
  const corpo = await corpoJson<CorpoTriagem>(req);

  // Valida o corpo inteiro antes de qualquer mutação: um campo inválido não
  // deixa a triagem meio aplicada.
  if (corpo.mode !== undefined && corpo.mode !== "confirm" && corpo.mode !== "autonomous") {
    throw new ErroApi("invalid_request", 'mode deve ser "confirm" ou "autonomous"');
  }
  if (corpo.muted !== undefined && typeof corpo.muted !== "boolean") {
    throw new ErroApi("invalid_request", "muted deve ser booleano");
  }
  if (
    corpo.resolvedAt !== undefined &&
    (typeof corpo.resolvedAt !== "string" ||
      (corpo.resolvedAt !== "" && !dataIsoValida(corpo.resolvedAt)))
  ) {
    throw new ErroApi("invalid_request", 'resolvedAt deve ser data ISO válida ou string vazia para reabrir');
  }
  if (corpo.note !== undefined && typeof corpo.note !== "string") {
    throw new ErroApi("invalid_request", "note deve ser string");
  }
  if (corpo.tags !== undefined && !Array.isArray(corpo.tags)) {
    throw new ErroApi("invalid_request", "tags deve ser lista");
  }

  if (corpo.mode !== undefined) await dsSetAutonomo(chave, corpo.mode === "autonomous");
  if (corpo.muted !== undefined) await dsSetMuted(chave, corpo.muted);
  // '' remove a resolução (reabre), como o setResolved do triage.
  if (corpo.resolvedAt !== undefined) await dsSetResolved(chave, corpo.resolvedAt);
  if (corpo.note !== undefined) await dsSetNote(chave, corpo.note);
  if (corpo.tags !== undefined) await dsSetEtiquetas(chave, corpo.tags!.map(String));

  return respostaOk({ slug, linha, chave, ...(await triagemDoChat(chave)) });
});

export const OPTIONS = (req: Request): NextResponse => preflight(req);
