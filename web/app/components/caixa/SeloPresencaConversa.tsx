"use client";

import { useEffect, useState } from "react";
import { reduzirMovimento } from "@/lib/movimento";
import type { PresencaAgente } from "@/lib/equipe/presenca-interna";
import { textoPresencaCabecalho } from "@/lib/equipe/presenca-interna";

/**
 * Selo anti-colisão da conversa (F8): "Ana está nesta conversa agora". Só
 * mostra — responder continua assumindo no servidor, nada é bloqueado. Lê a
 * presença que o Timeline já mantém viva (heartbeat de 6 s); aqui só se lê,
 * a cada 8 s, e some sozinho quando ninguém mais está olhando.
 */
export function SeloPresencaConversa({ slug }: { slug: string }) {
  const [outros, setOutros] = useState<PresencaAgente[]>([]);
  const [reduzir, setReduzir] = useState(false);
  useEffect(() => setReduzir(reduzirMovimento()), []);

  useEffect(() => {
    let alive = true;
    setOutros([]);
    const ler = () => {
      if (document.visibilityState !== "visible") return;
      fetch(`/api/atendimento/presenca-interna?slug=${encodeURIComponent(slug)}`, { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((d: { outros?: PresencaAgente[] } | null) => {
          if (alive && Array.isArray(d?.outros)) setOutros(d.outros);
        })
        .catch(() => {});
    };
    ler();
    const id = setInterval(ler, 8000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [slug]);

  const texto = textoPresencaCabecalho(outros);
  if (!texto) return null;

  return (
    <span
      role="status"
      title="Outra pessoa da equipe está nesta conversa agora — vocês podem acabar respondendo juntos"
      className="inline-flex items-center gap-1.5 whitespace-nowrap text-warn"
    >
      <span className={`h-2 w-2 rounded-full bg-warn ${reduzir ? "" : "animate-pulse"}`} />
      {texto}
    </span>
  );
}
