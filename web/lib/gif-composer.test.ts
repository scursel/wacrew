import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// Bubble/Composer são TSX e o vitest roda em node (sem DOM): como em ime-enter.test.ts,
// o teste confere a guarda no código-fonte dos componentes.
const ler = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");

function fatia(src: string, inicio: string, fim: string): string {
  const a = src.indexOf(inicio);
  if (a < 0) return "";
  const b = src.indexOf(fim, a + inicio.length);
  return src.slice(a, b < 0 ? undefined : b);
}

describe("GIF e Composer (review itens 12 e 13)", () => {
  it("GifVideo chama play() quando libera o autoplay, em vez de só torcer na prop", () => {
    const corpo = fatia(ler("../app/components/chat/Bubble.tsx"), "function GifVideo(", "\nfunction Media(");
    expect(corpo).toMatch(/\.play\(\)/);
    expect(corpo).toMatch(/ref=\{videoRef\}/);
  });

  it("colar durante o envio avisa em vez de descartar em silêncio", () => {
    const corpo = fatia(ler("../app/components/chat/Composer.tsx"), "function onPaste(", "\n  function ");
    expect(corpo).toMatch(/if \(sending\) \{\s*setError\(/);
  });

  it("pendentes só são limpos na troca de conversa (slug), não quando o groupJid resolve", () => {
    const src = ler("../app/components/chat/Composer.tsx");
    const corpo = fatia(src, "A imagem colada pertence", "// Ao abrir/trocar de conversa");
    expect(corpo).toContain("}, [slug]);");
    expect(corpo).not.toMatch(/\},\s*\[[^\]]*groupJid/);
  });
});
