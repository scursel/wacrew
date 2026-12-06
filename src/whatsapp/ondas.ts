/**
 * Ondas da nota de voz. O WhatsApp desenha as barrinhas do áudio a partir de
 * 64 valores (0–100) que vão junto na mensagem; sem eles a nota de voz chega
 * lisa, o que não acontece com áudio gravado no celular. O Baileys só calcula
 * isso com uma dependência opcional (`audio-decode`) e, quando ela falta,
 * segue em silêncio sem as ondas — por isso o cálculo fica aqui, via ffmpeg.
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const pexec = promisify(execFile);

export const AMOSTRAS_ONDA = 64;
/** Taxa baixa basta: a onda é a média de volume em 64 fatias. */
const TAXA_PCM = 8000;

/** Média do volume em `amostras` fatias, escalada para 0–100 pelo pico. */
export function ondasDoAudio(pcm: ArrayLike<number>, amostras = AMOSTRAS_ONDA): Uint8Array {
  const saida = new Uint8Array(amostras);
  const bloco = Math.floor(pcm.length / amostras);
  if (bloco === 0) return saida;
  const medias: number[] = [];
  for (let i = 0; i < amostras; i++) {
    let soma = 0;
    for (let j = 0; j < bloco; j++) soma += Math.abs(pcm[i * bloco + j] ?? 0);
    medias.push(soma / bloco);
  }
  const pico = Math.max(...medias);
  if (pico <= 0) return saida;
  for (let i = 0; i < amostras; i++) saida[i] = Math.round(((medias[i] ?? 0) / pico) * 100);
  return saida;
}

/** Ondas e duração (s) de um arquivo de áudio; null se o ffmpeg falhar. */
export async function lerOndas(
  caminho: string,
): Promise<{ waveform: Uint8Array; seconds: number } | null> {
  try {
    const { stdout } = await pexec(
      'ffmpeg',
      ['-v', 'error', '-i', caminho, '-ac', '1', '-ar', String(TAXA_PCM), '-f', 'f32le', '-'],
      { encoding: 'buffer', maxBuffer: 64 * 1024 * 1024 },
    );
    const buf = stdout as Buffer;
    const pcm = new Float32Array(buf.buffer, buf.byteOffset, Math.floor(buf.byteLength / 4));
    if (pcm.length === 0) return null;
    return { waveform: ondasDoAudio(pcm), seconds: Math.max(1, Math.round(pcm.length / TAXA_PCM)) };
  } catch {
    return null;
  }
}
