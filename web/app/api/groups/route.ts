import { NextResponse } from "next/server";
import { readGroupsWithTags, setGroupTags, setManyWatch } from "@/lib/config";
import { linhaResolvida } from "@/lib/paths";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Grupos da linha (`?linha=` validado); sem parâmetro, a padrão como hoje. */
export async function GET(req: Request) {
  const linhaParam = new URL(req.url).searchParams.get("linha");
  let linha: string | undefined;
  try {
    linha = linhaParam ? linhaResolvida(linhaParam).id : undefined;
  } catch {
    return NextResponse.json({ error: "linha desconhecida" }, { status: 400 });
  }
  return NextResponse.json(await readGroupsWithTags(linha));
}

interface Body {
  id?: string;
  ids?: string[];
  watch?: boolean;
  tags?: string[];
  linha?: string;
}

export async function POST(req: Request) {
  let body: Body;
  try {
    body = (await req.json()) as Body;
  } catch {
    return NextResponse.json({ error: "JSON inválido" }, { status: 400 });
  }

  let linha: string | undefined;
  try {
    linha = body.linha ? linhaResolvida(body.linha).id : undefined;
  } catch {
    return NextResponse.json({ error: "linha desconhecida" }, { status: 400 });
  }

  // Tags de um grupo
  if (typeof body.id === "string" && Array.isArray(body.tags)) {
    return NextResponse.json(await setGroupTags(body.id, body.tags, linha));
  }

  // Watch em lote ou individual
  if (typeof body.watch === "boolean") {
    const ids = body.ids ?? (body.id ? [body.id] : []);
    if (ids.length === 0) {
      return NextResponse.json({ error: "id/ids ausente" }, { status: 400 });
    }
    return NextResponse.json(await setManyWatch(ids, body.watch, linha));
  }

  return NextResponse.json({ error: "payload inválido" }, { status: 400 });
}
