import { NextResponse } from "next/server";
import { readTriage, setAlert, setAutonomo, setCopilot, setLastSeen, setLastSeenVarios, setMarkedUnread, setMuted, setNote, setSnooze, setStatus, setTypos, setEtiquetas, setEtiquetasPadrao, setLatenciaMaxima, setSinalIgnorado, type StatusConversa } from "@/lib/triage";
import { resolverIrmaosDmDireto } from "@/lib/dm-conversa";
import { resolverConversa } from "@/lib/equipe/resolver";
import { DONO, registrar } from "@/lib/equipe/atribuicoes";
import { canonicoGlobal, quemNoPainel } from "@/lib/equipe/quem";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json(await readTriage());
}

interface BulkValue {
  slugs?: string[];
  op?: "resolver" | "silenciar" | "etiquetar" | "naoLida";
  muted?: boolean;
  etiqueta?: string;
}

interface TriagePost {
  action?: "resolved" | "status" | "snooze" | "markedUnread" | "bulk" | "muted" | "note" | "lastSeen" | "copilot" | "alertar" | "autonomo" | "typos" | "etiquetas" | "etiquetasPadrao" | "latenciaMaxima" | "ignorarSinal";
  slug?: string;
  value?: string | boolean | number | null | BulkValue | string[];
}

export async function POST(req: Request) {
  let body: TriagePost;
  try {
    body = (await req.json()) as TriagePost;
  } catch {
    return NextResponse.json({ error: "JSON inválido" }, { status: 400 });
  }

  const { action, slug, value } = body;

  // Quem resolve/reabre assina o histórico de atribuição: o admin com acesso à área do
  // dono entra com o próprio login; o dono (e o dev local sem login) segue como @dono.
  const quem = await quemNoPainel().catch(() => null);
  const por = quem?.papel === "atendente" ? quem.login : DONO;
  // Campos do contrato O2 devolvidos junto do `ok` (confirmar sem refresh global).
  let extra: Record<string, unknown> = {};

  if (action === "bulk") {
    const bulk = (value && typeof value === "object" && !Array.isArray(value) ? value : null) as BulkValue | null;
    const slugs = Array.isArray(bulk?.slugs) ? bulk.slugs.filter((s): s is string => typeof s === "string" && Boolean(s)) : [];
    if (slugs.length === 0 || !bulk?.op) {
      return NextResponse.json({ error: "bulk inválido" }, { status: 400 });
    }
    const agora = new Date().toISOString();
    const t = await readTriage();
    const chavesBulk: string[] = [];
    for (const s of slugs) {
      switch (bulk.op) {
        case "resolver": {
          const r = await resolverConversa(s, agora, por);
          chavesBulk.push(...(r?.chaves ?? [s]));
          break;
        }
        case "silenciar":
          await setMuted(s, bulk.muted ?? true);
          break;
        case "naoLida":
          await setMarkedUnread(s, true);
          break;
        case "etiquetar": {
          const tag = typeof bulk.etiqueta === "string" ? bulk.etiqueta.trim() : "";
          if (tag) await setEtiquetas(s, [...(t.etiquetas[s] ?? []), tag]);
          break;
        }
      }
    }
    if (bulk.op === "resolver") extra = { chaves: chavesBulk, resolvidoEm: agora, confirmadoEmMs: Date.now() };
    return NextResponse.json({ ok: true, ...extra });
  }

  if (typeof slug !== "string" || !slug) {
    return NextResponse.json({ error: "slug inválido" }, { status: 400 });
  }

  switch (action) {
    case "resolved": {
      if (typeof value !== "string") {
        return NextResponse.json({ error: "value deve ser string" }, { status: 400 });
      }
      const r = await resolverConversa(slug, value, por);
      extra = { slug, chaves: r?.chaves ?? [slug], resolvidoEm: r?.resolvidoEm ?? (value || null), confirmadoEmMs: Date.now() };
      break;
    }
    case "status": {
      if (value !== null && value !== "aberta" && value !== "pendente" && value !== "adiada" && value !== "resolvida") {
        return NextResponse.json({ error: "status inválido" }, { status: 400 });
      }
      // Reabrir pelo status é o mesmo gesto do botão Reabrir: além de apagar o corte
      // (setStatus), registra o evento na atribuição — que limpa o `resolvidoEm` e impede
      // a IA de tratar a conversa reaberta à mão como atendimento novo. Só quando ela
      // estava resolvida: pendente numa conversa comum não é reabertura.
      const reabrindo = value === null || value === "aberta" || value === "pendente";
      const antes = reabrindo ? await readTriage() : null;
      await setStatus(slug, value as StatusConversa | null);
      if (antes && (antes.resolved[slug] || antes.status[slug] === "resolvida")) {
        try {
          await registrar((await canonicoGlobal())(slug), { tipo: "reabrir", por });
        } catch (e) {
          console.error("[atribuição] não foi possível registrar a reabertura", e);
        }
      }
      extra = {
        slug,
        chaves: [slug],
        resolvidoEm: value === "resolvida" ? ((await readTriage()).resolved[slug] ?? null) : reabrindo ? null : undefined,
        confirmadoEmMs: Date.now(),
      };
      break;
    }
    case "snooze":
      if (value !== null && typeof value !== "string") {
        return NextResponse.json({ error: "value deve ser string ISO ou null" }, { status: 400 });
      }
      await setSnooze(slug, value || null);
      break;
    case "markedUnread":
      if (typeof value !== "boolean") {
        return NextResponse.json({ error: "value deve ser boolean" }, { status: 400 });
      }
      await setMarkedUnread(slug, value);
      break;
    case "muted":
      if (typeof value !== "boolean") {
        return NextResponse.json({ error: "value deve ser boolean" }, { status: 400 });
      }
      await setMuted(slug, value);
      break;
    case "copilot":
      if (typeof value !== "boolean") {
        return NextResponse.json({ error: "value deve ser boolean" }, { status: 400 });
      }
      await setCopilot(slug, value);
      break;
    case "alertar":
      if (typeof value !== "boolean") {
        return NextResponse.json({ error: "value deve ser boolean" }, { status: 400 });
      }
      await setAlert(slug, value);
      break;
    case "note":
      if (typeof value !== "string") {
        return NextResponse.json({ error: "value deve ser string" }, { status: 400 });
      }
      await setNote(slug, value);
      break;
    case "lastSeen": {
      if (typeof value !== "string") {
        return NextResponse.json({ error: "value deve ser string" }, { status: 400 });
      }
      if (value === "") {
        await setLastSeen(slug, "");
        extra = { slug, chaves: [slug], vistoEm: "", confirmadoEmMs: Date.now() };
        break;
      }
      // Contrato O2: o visto do dono vale para todos os irmãos da DM, com a hora do servidor (o mesmo da equipe).
      const agora = new Date().toISOString();
      const { irmaos } = await resolverIrmaosDmDireto(slug).catch(() => ({ irmaos: [slug] }));
      await setLastSeenVarios(irmaos, agora);
      extra = { slug, chaves: irmaos, vistoEm: agora, confirmadoEmMs: Date.now() };
      break;
    }
    case "autonomo":
      if (typeof value !== "boolean") {
        return NextResponse.json({ error: "value deve ser boolean" }, { status: 400 });
      }
      await setAutonomo(slug, value);
      break;
    case "latenciaMaxima":
      if (value !== null && (typeof value !== "number" || !(value > 0))) {
        return NextResponse.json({ error: "value deve ser número > 0 ou null" }, { status: 400 });
      }
      await setLatenciaMaxima(slug, value);
      break;
    case "typos":
      if (typeof value !== "boolean") {
        return NextResponse.json({ error: "value deve ser boolean" }, { status: 400 });
      }
      await setTypos(slug, value === true);
      break;
    case "etiquetas":
      if (!Array.isArray(value) || !value.every((v) => typeof v === "string")) {
        return NextResponse.json({ error: "value deve ser string[]" }, { status: 400 });
      }
      await setEtiquetas(slug, value);
      break;
    case "etiquetasPadrao": {
      if (!Array.isArray(value) || !value.every((v) => typeof v === "string")) {
        return NextResponse.json({ error: "value deve ser string[]" }, { status: 400 });
      }
      const etiquetasPadrao = await setEtiquetasPadrao(value);
      return NextResponse.json({ ok: true, etiquetasPadrao });
    }
    case "ignorarSinal":
      if (typeof value !== "boolean") {
        return NextResponse.json({ error: "value deve ser boolean" }, { status: 400 });
      }
      await setSinalIgnorado(slug, value);
      break;
    default:
      return NextResponse.json({ error: "action inválida" }, { status: 400 });
  }

  return NextResponse.json({ ok: true, ...extra });
}
