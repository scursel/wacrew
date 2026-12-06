import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { access, mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, extname, join } from "node:path";
import { BATCH_LIMIT, selectBatch } from "./batch-select";
import { cloudPost, mcpRemote } from "./cloud";
import { ensureLocalMedia, isMediaLocal } from "./cloud-media";
import { readSettings } from "./config";
import { transcriptPathFor } from "./data";
import { AVISO_SEM_MODELO } from "./ia/aviso";
import { resolverIA } from "./ia/provedor";
import { semChave } from "./ia/texto";
import { binPath } from "./paths";
import { anotarSaude } from "./saude-ia";

const MLX_BIN = process.env.WAC_MLX_WHISPER ?? "mlx_whisper";
const SERVICE_URL = `http://127.0.0.1:${process.env.WAC_TRANSCRIBE_PORT ?? "4320"}`;
const BASE_OPENROUTER = "https://openrouter.ai/api/v1";
const OR_MODEL = process.env.TRANSCRIBE_OPENROUTER_MODEL ?? "elevenlabs/scribe-v2";
/** STT em nuvem não aceita arquivo gigante: recusa antes de ler em RAM. */
const LIMITE_STT_BYTES = 25 * 1024 * 1024;

type Backend = "mlx" | "openrouter";

/**
 * Backend de transcrição. `auto` (default): Apple Silicon (Mac) usa o MLX local;
 * qualquer outro SO (Linux/Windows/nuvem) cai pro OpenRouter STT. Força com a env
 * TRANSCRIBE_BACKEND=mlx|openrouter.
 */
function pickBackend(): Backend {
  const forced = process.env.TRANSCRIBE_BACKEND?.toLowerCase();
  if (forced === "mlx" || forced === "openrouter") return forced;
  return process.platform === "darwin" && process.arch === "arm64" ? "mlx" : "openrouter";
}

/** Motor efetivo de transcrição neste servidor: MLX local (Mac) ou 9router (nuvem/Linux). */
export function transcricaoBackend(): "mlx" | "9router" {
  return pickBackend() === "mlx" ? "mlx" : "9router";
}

/**
 * Transcrição na nuvem pelo modelo escolhido na tela de IA (9router): multipart
 * (`file`, `model`, `language`), aceita o `.ogg` do WhatsApp direto. Sem escolha,
 * fica desligada.
 */
async function viaNuvem(absPath: string, language: string): Promise<string> {
  // Só o modelo escolhido na tela de IA: sem escolha, a chave vem vazia e nada sai.
  const destino = await resolverIA("transcricao", { baseUrl: BASE_OPENROUTER, chave: "", modelo: OR_MODEL });
  if (!destino.chave.trim()) {
    throw new Error(
      destino.via === "9router"
        ? "chave do 9router ausente — necessária p/ transcrição na nuvem."
        : `${AVISO_SEM_MODELO} (transcrição).`,
    );
  }

  const format = (extname(absPath).slice(1) || "ogg").toLowerCase();
  if (format === "mp4" || format === "gif") {
    throw new Error(`transcrição (STT) aceita áudio, não vídeo bruto .${format}; use assistir_video para vídeo`);
  }
  const tamanho = (await stat(absPath)).size;
  if (tamanho > LIMITE_STT_BYTES) {
    throw new Error(`áudio acima do limite de ${Math.round(LIMITE_STT_BYTES / (1024 * 1024))} MB para transcrição`);
  }

  const buf = await readFile(absPath);
  const form = new FormData();
  form.append("file", new Blob([buf]), `audio.${format}`);
  form.append("model", destino.modelo);
  if (language && language !== "auto") form.append("language", language);
  const res = await fetch(`${destino.baseUrl}/audio/transcriptions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${destino.chave}` },
    body: form,
    signal: AbortSignal.timeout(60_000),
  });
  const data = (await res.json().catch(() => ({}))) as { text?: string; error?: { message?: string } | string };
  if (!res.ok || typeof data.text !== "string") {
    const msg = typeof data.error === "string" ? data.error : data.error?.message;
    throw new Error(semChave(msg ?? `9router STT falhou (HTTP ${res.status}).`, destino.chave));
  }
  return data.text.trim();
}

/**
 * Fila serial: uma transcrição por vez. Com o serviço morno isso só evita
 * sobreposição; o modelo já fica quente entre chamadas.
 */
let chain: Promise<unknown> = Promise.resolve();
function enqueue<T>(task: () => Promise<T>): Promise<T> {
  const run = chain.then(task, task);
  chain = run.catch(() => undefined);
  return run;
}

/** Tenta o serviço morno (modelo já carregado). Lança se ele estiver fora. */
async function viaService(absPath: string, model: string, language: string): Promise<string> {
  const res = await fetch(`${SERVICE_URL}/transcribe`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path: absPath, model, language }),
    signal: AbortSignal.timeout(30_000),
  });
  const data = (await res.json()) as { text?: string; error?: string };
  if (!res.ok || typeof data.text !== "string") {
    throw new Error(data.error ?? "serviço de transcrição falhou");
  }
  return data.text;
}

/** Fallback: roda o mlx_whisper como processo efêmero (recarrega o modelo). */
function viaCli(mediaAbsPath: string, model: string, language: string): Promise<string> {
  return (async () => {
    const tmp = await mkdtemp(join(tmpdir(), "wac-tx-"));
    try {
      await new Promise<void>((resolve, reject) => {
        let stderr = "";
        let child: ReturnType<typeof spawn>;
        const timeout = setTimeout(() => {
          child?.kill();
          reject(new Error("mlx_whisper demorou demais (timeout)"));
        }, 60_000);
        try {
          child = spawn(
            MLX_BIN,
            [
              mediaAbsPath,
              "--model", model,
              "--language", language,
              "--task", "transcribe",
              "-f", "txt",
              "-o", tmp,
              "--output-name", "out",
            ],
            { env: { ...process.env, PATH: binPath() }, stdio: ["ignore", "ignore", "pipe"] },
          );
        } catch (err) {
          clearTimeout(timeout);
          reject(err);
          return;
        }
        child.stderr?.on("data", (c) => {
          stderr += String(c);
        });
        child.on("error", (err) => {
          clearTimeout(timeout);
          reject(err);
        });
        child.on("close", (code) => {
          clearTimeout(timeout);
          code === 0
            ? resolve()
            : reject(new Error(`mlx_whisper saiu com código ${code}: ${stderr.slice(-300)}`));
        });
      });
      return (await readFile(join(tmp, "out.txt"), "utf8")).trim();
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  })();
}

async function runTranscription(absPath: string, model: string, language: string): Promise<string> {
  if (pickBackend() === "openrouter") {
    try {
      const texto = await viaNuvem(absPath, language);
      await anotarSaude("transcricao", null);
      return texto;
    } catch (err) {
      await anotarSaude("transcricao", err instanceof Error ? err.message : String(err));
      throw err;
    }
  }
  try {
    return await viaService(absPath, model, language);
  } catch {
    // Serviço MLX fora do ar? Cai pro CLI (mais lento, mas funciona).
    return viaCli(absPath, model, language);
  }
}

/** Lê o sidecar se já existir (dedup). */
async function cached(sidecar: string): Promise<string | null> {
  try {
    await access(sidecar);
    return (await readFile(sidecar, "utf8")).trim();
  } catch {
    return null;
  }
}

/** Já existe transcrição desta mídia NESTE disco? */
export async function temTranscricaoLocal(slug: string, mediaPath: string): Promise<boolean> {
  return (await cached(transcriptPathFor(slug, mediaPath))) !== null;
}

/**
 * Em modo remoto, sobe o texto pro sidecar da NUVEM. A transcrição roda aqui
 * (MLX), mas quem responde `ler_mensagens`/pendentes é a nuvem: sem isso ela
 * seguiria listando a mídia como não transcrita e o lote nunca avançaria.
 * Best-effort: falha não derruba a transcrição (o cache local já existe).
 */
export async function publicarTranscricao(slug: string, mediaPath: string, text: string): Promise<void> {
  if (!mcpRemote()) return;
  try {
    await cloudPost("/api/transcripts", { slug, mediaPath, text });
  } catch {
    // a nuvem fica desatualizada até a próxima tentativa; o texto já está salvo aqui
  }
}

/**
 * Resolve o mediaPath a partir do id da mensagem (campo `id` de ler_mensagens) —
 * a IA costuma ter o id à mão, não o mediaPath.
 */
export function mediaPathPorId(
  msgs: ReadonlyArray<{ id: string; type: string; mediaPath: string | null }>,
  id: string,
): { ok: true; mediaPath: string } | { ok: false; motivo: string } {
  const m = msgs.find((x) => x.id === id);
  if (!m) return { ok: false, motivo: `mensagem ${id} não encontrada neste chat` };
  if (!m.mediaPath || !["audio", "video", "gif"].includes(m.type)) {
    return { ok: false, motivo: `mensagem ${id} é do tipo ${m.type}, sem áudio/vídeo pra transcrever` };
  }
  return { ok: true, mediaPath: m.mediaPath };
}

/**
 * Transcreve uma mídia (ou devolve do cache) e grava o sidecar. A nuvem (STT)
 * NÃO entra na fila serial do MLX: um timeout do 9router não pode travar as
 * transcrições locais. O MLX continua serializado (o modelo morno é único).
 */
export function transcribe(slug: string, mediaPath: string): Promise<string> {
  const sidecar = transcriptPathFor(slug, mediaPath);
  return pickBackend() === "openrouter"
    ? transcreverNuvem(slug, mediaPath, sidecar)
    : enqueue(() => transcreverMlx(slug, mediaPath, sidecar));
}

async function transcreverNuvem(slug: string, mediaPath: string, sidecar: string): Promise<string> {
  const hit = await cached(sidecar);
  if (hit !== null) return hit;
  const { language } = await readSettings();
  const text = await runTranscription(await ensureLocalMedia(mediaPath), "", language);
  await gravarSidecar(sidecar, text);
  await publicarTranscricao(slug, mediaPath, text);
  return text;
}

async function transcreverMlx(slug: string, mediaPath: string, sidecar: string): Promise<string> {
  const hit = await cached(sidecar);
  if (hit !== null) return hit;
  const { model, language } = await readSettings();
  const text = await runTranscription(await ensureLocalMedia(mediaPath), model, language);
  await gravarSidecar(sidecar, text);
  await publicarTranscricao(slug, mediaPath, text);
  return text;
}

/** Sidecar em tmp + rename: leitor concorrente nunca vê arquivo pela metade. */
async function gravarSidecar(sidecar: string, text: string): Promise<void> {
  await mkdir(dirname(sidecar), { recursive: true });
  const tmp = `${sidecar}.${randomUUID()}.tmp`;
  await writeFile(tmp, `${text}\n`, "utf8");
  await rename(tmp, sidecar);
}

export interface BatchResult {
  /** [mediaPath, texto] dos transcritos nesta chamada. */
  textos: Array<[string, string]>;
  /** Quantos pendentes sobraram além do teto (chame de novo pra continuar). */
  restantes: number;
  /** Mídias que já tinham transcrição local: não ocupam vaga do lote; em modo
   *  remoto o texto é (re)publicado na nuvem pra ela parar de listá-las. */
  emCache: string[];
  /** Erros agregados dos itens que falharam (não engole mais em silêncio). */
  erros: string[];
}

/**
 * Transcreve um lote dos pendentes, COM PROTEÇÃO contra travamento:
 *  - no máximo `limite` por chamada (default BATCH_LIMIT), pra não ficar preso
 *    processando dezenas de uma vez;
 *  - os que só estão na nuvem são BAIXADOS EM PARALELO (não em série, que era o
 *    que pendurava a chamada até somar o timeout de cada cloudFetch);
 *  - a transcrição em si roda em série, mas o serviço já serializa via lock (1
 *    modelo MLX), então paralelizar a transcrição não ajudaria de qualquer forma.
 * Retorna os textos + quanto ficou de fora, pra o chamador avisar.
 */
export async function transcribeBatch(
  slug: string,
  mediaPaths: string[],
  limite: number = BATCH_LIMIT,
): Promise<BatchResult> {
  // Já transcritas aqui ficam fora do lote (senão o cache devolvia sempre as
  // mesmas e as demais nunca chegavam a vez); só (re)publica na nuvem.
  const cacheFlags = await Promise.all(mediaPaths.map((mp) => temTranscricaoLocal(slug, mp)));
  const emCache = mediaPaths.filter((_, i) => cacheFlags[i]);
  await Promise.allSettled(
    emCache.map(async (mp) => publicarTranscricao(slug, mp, await transcribe(slug, mp))),
  );
  const pendentes = mediaPaths.filter((_, i) => !cacheFlags[i]);

  const localFlags = await Promise.all(pendentes.map((mp) => isMediaLocal(mp)));
  const locais = new Set(pendentes.filter((_, i) => localFlags[i]));
  const { processar, restantes } = selectBatch(pendentes, locais, limite);

  // Baixa em PARALELO os que estão na nuvem (cacheia no disco). O timeout do
  // cloudFetch protege cada um; em paralelo o tempo total é ~o do mais lento, não
  // a soma. Falha de download de um item não derruba os outros.
  await Promise.allSettled(processar.filter((mp) => !locais.has(mp)).map((mp) => ensureLocalMedia(mp)));

  const textos: Array<[string, string]> = [];
  const erros: string[] = [];
  for (const mp of processar) {
    try {
      textos.push([mp, await transcribe(slug, mp)]);
    } catch (e) {
      // segue os demais, mas reporta o erro no final em vez de sumir com ele.
      erros.push(`${mp}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return { textos, restantes, emCache, erros };
}
