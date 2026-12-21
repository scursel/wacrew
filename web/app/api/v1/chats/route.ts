import { NextResponse } from "next/server";
import { ErroApi, preflight, respostaOk, rota } from "@/lib/api-v1";
import { readGroupsConfig, type GroupEntry } from "@/lib/config";
import { listGroups } from "@/lib/data";
import { chaveDe, idDaLinhaPadrao, linhaPorId } from "@/lib/linhas";
import { linhaResolvida, registroDeLinhas } from "@/lib/paths";
import { slugify } from "@/lib/slug";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const LIMITE_PADRAO = 100;
const LIMITE_MAX = 500;

/**
 * Lista os chats. Paginação por deslocamento simples (`offset`): a lista é
 * pequena e reordena por atividade, então cursor por id não ajudaria aqui.
 * Em instalação multi-linha cada item traz `linha`/`chave`; `?linha=` filtra.
 */
export const GET = rota("read", async ({ req }) => {
  const url = new URL(req.url);
  const busca = (url.searchParams.get("q") ?? "").trim().toLowerCase();
  const linhaParam = url.searchParams.get("linha");
  const cru = Number(url.searchParams.get("limit"));
  const limite = Number.isFinite(cru) && cru > 0 ? Math.min(cru, LIMITE_MAX) : LIMITE_PADRAO;
  const offset = Math.max(0, Number(url.searchParams.get("offset")) || 0);

  const registro = registroDeLinhas();
  const padrao = idDaLinhaPadrao(registro);
  let linhaFiltro: string | undefined;
  if (linhaParam) {
    if (!linhaPorId(linhaParam, registro) && linhaParam !== padrao) {
      throw new ErroApi("invalid_request", `linha desconhecida: "${linhaParam}"`);
    }
    linhaFiltro = linhaResolvida(linhaParam, registro).id;
  }

  const grupos = await listGroups();
  const linhas = new Set(grupos.map((g) => g.linha ?? padrao));
  const configs = new Map<string, GroupEntry[]>();
  await Promise.all(
    [...linhas].map(async (linha) => {
      configs.set(linha, await readGroupsConfig(linha).catch(() => []));
    }),
  );

  const filtrados = grupos.filter((g) => {
    const linha = g.linha ?? padrao;
    if (linhaFiltro && linha !== linhaFiltro) return false;
    if (!busca) return true;
    const chave = g.chave ?? chaveDe(linha, g.slug, registro);
    return (
      g.name.toLowerCase().includes(busca) ||
      g.slug.includes(busca) ||
      chave.toLowerCase().includes(busca)
    );
  });

  const pagina = filtrados.slice(offset, offset + limite);
  return respostaOk(
    pagina.map((g) => {
      const linha = g.linha ?? padrao;
      const config = configs.get(linha) ?? [];
      const jid = config.find((c) => (c.slug ?? slugify(c.name)) === g.slug)?.id ?? null;
      return {
        slug: g.slug,
        linha,
        chave: g.chave ?? chaveDe(linha, g.slug, registro),
        name: g.name,
        jid,
        messageCount: g.messageCount,
        lastTimestamp: g.lastTimestamp,
        lastPreview: g.lastPreview,
        avatarPath: g.avatarPath,
        unread: g.unread,
        pinned: g.pinned ?? false,
        muted: g.muted ?? false,
        archived: g.archived ?? false,
      };
    }),
    {
      page: {
        next: offset + limite < filtrados.length ? String(offset + limite) : null,
        hasMore: offset + limite < filtrados.length,
      },
    },
  );
});

export const OPTIONS = (req: Request): NextResponse => preflight(req);
