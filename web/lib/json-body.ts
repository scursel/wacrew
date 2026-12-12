export type JsonBodyResult =
  | { ok: true; body: Record<string, unknown> }
  | { ok: false; error: string };

export async function parseJsonObjectBody(
  req: Request,
): Promise<JsonBodyResult> {
  let parsed: unknown;
  try {
    parsed = await req.json();
  } catch {
    return { ok: false, error: "JSON inválido" };
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return { ok: false, error: "corpo deve ser um objeto" };
  }
  return { ok: true, body: parsed as Record<string, unknown> };
}

export type AgentSeenUpdatesResult =
  | { ok: true; updates: Record<string, string> }
  | { ok: false; error: string };

export function validateAgentSeenUpdates(
  body: Record<string, unknown>,
): AgentSeenUpdatesResult {
  const { updates } = body;
  if (updates === undefined) return { ok: true, updates: {} };
  if (typeof updates !== "object" || updates === null || Array.isArray(updates)) {
    return { ok: false, error: "updates deve ser um objeto" };
  }
  for (const value of Object.values(updates as Record<string, unknown>)) {
    if (typeof value !== "string") {
      return { ok: false, error: "updates deve conter apenas strings" };
    }
  }
  return { ok: true, updates: updates as Record<string, string> };
}
