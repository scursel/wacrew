import { NextResponse } from "next/server";
import { slugValido } from "@/lib/api-v1";
import { atendimentoComAutor, janelaComCitacoes } from "@/lib/autores-conversa";
import { readGroupMessages } from "@/lib/data";
import { fundirMensagens } from "@/lib/dm-irmaos";
import { resolverIrmaosDm } from "@/lib/dm-conversa";
import { janelaDaConversa } from "@/lib/equipe/conversa";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Janela padrão do chat: o suficiente pra contexto sem serializar o histórico
// inteiro (grupo grande = dezenas de MB por request; o poll roda a cada 3s).
const DEFAULT_LIMIT = 150;
const MAX_LIMIT = 500;

export async function GET(req: Request) {
  const url = new URL(req.url);
  const slug = url.searchParams.get("slug");
  if (!slug || !slugValido(slug)) {
    return NextResponse.json({ error: "slug inválido" }, { status: 400 });
  }
  const before = url.searchParams.get("before") ?? undefined;
  if (before && !/^[\w=+/-]{1,128}$/.test(before)) {
    return NextResponse.json({ error: "before inválido" }, { status: 400 });
  }
  const { irmaos } = await resolverIrmaosDm(slug);
  // all=1 devolve o histórico inteiro (consumidor: o MCP em modo remoto, que
  // precisa da mesma visão que teria lendo o disco). O painel segue paginando.
  if (url.searchParams.get("all") === "1") {
    if (before) {
      return NextResponse.json(await janelaDaConversa(irmaos, { limit: Number.MAX_SAFE_INTEGER, before }));
    }
    const listas = await Promise.all(irmaos.map((s) => readGroupMessages(s, { irmaos })));
    return NextResponse.json(fundirMensagens(listas));
  }
  const rawLimit = Number(url.searchParams.get("limit"));
  const limit = Number.isFinite(rawLimit) && rawLimit > 0
    ? Math.min(rawLimit, MAX_LIMIT)
    : DEFAULT_LIMIT;
  const mensagens = janelaComCitacoes(irmaos, { limit, before });
  if (!before && url.searchParams.get("ultimoAtendimento") === "1") {
    const [messages, atendimento] = await Promise.all([mensagens, atendimentoComAutor(irmaos)]);
    return NextResponse.json({ messages, ultimoAtendimento: atendimento });
  }
  return NextResponse.json(await mensagens);
}
