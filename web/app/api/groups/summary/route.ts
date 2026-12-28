import { NextResponse } from "next/server";
import { listGroups } from "@/lib/data";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const groups = await listGroups();
  // Nome não identifica o destino: pode mudar ou se repetir em outra linha.
  return NextResponse.json(groups.map((g) => ({ ...g, jid: g.jid ?? null })));
}
