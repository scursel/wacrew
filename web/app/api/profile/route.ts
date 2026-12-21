import { NextResponse } from "next/server";
import { parseJsonObjectBody } from "@/lib/json-body";
import { cabecalhoControle, urlDeControleDoPedido } from "@/lib/paths";

export const runtime = "nodejs";

interface ProfileBody {
  name?: string;
  status?: string;
  picturePath?: string;
  linha?: string;
}

async function fwd(controle: string, rota: string, body: unknown): Promise<void> {
  const res = await fetch(`${controle}${rota}`, {
    method: "POST",
    headers: cabecalhoControle(),
    body: JSON.stringify(body),
  });
  const data = (await res.json()) as { ok?: boolean; error?: string };
  if (!res.ok || !data.ok) throw new Error(data.error ?? `falha em ${rota}`);
}

export async function POST(req: Request) {
  const parsed = await parseJsonObjectBody(req);
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }
  const { name, status, picturePath, linha } = parsed.body as ProfileBody;
  if (!name && !status && !picturePath) {
    return NextResponse.json({ error: "nada para editar" }, { status: 400 });
  }
  let controle: string;
  try {
    controle = urlDeControleDoPedido(null, linha ?? null);
  } catch {
    return NextResponse.json({ error: "linha desconhecida" }, { status: 400 });
  }
  try {
    if (name) await fwd(controle, "/profile/name", { name });
    if (status) await fwd(controle, "/profile/status", { status });
    if (picturePath) await fwd(controle, "/profile/picture", { path: picturePath });
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "erro" },
      { status: 500 },
    );
  }
}
