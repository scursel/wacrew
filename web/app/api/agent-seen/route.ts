import { NextResponse } from "next/server";
import { readAgentSeen, setAgentSeenMany } from "@/lib/agent-seen";
import { parseJsonObjectBody, validateAgentSeenUpdates } from "@/lib/json-body";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json(await readAgentSeen());
}

export async function POST(req: Request) {
  const parsed = await parseJsonObjectBody(req);
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }
  const checked = validateAgentSeenUpdates(parsed.body);
  if (!checked.ok) {
    return NextResponse.json({ error: checked.error }, { status: 400 });
  }
  await setAgentSeenMany(checked.updates);
  return NextResponse.json({ ok: true });
}
