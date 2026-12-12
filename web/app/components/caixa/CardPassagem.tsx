"use client";

import { useEffect, useState } from "react";
import { Button } from "../ui";

interface EventoDelegacao {
  ts: string;
  tipo: string;
  por?: string;
  porNome?: string | null;
  para?: string | null;
  paraNome?: string | null;
  resumo?: string;
  nota?: string;
  motivo?: string;
}

/**
 * Card da última passagem (F8) no topo do painel do cliente: quem passou a
 * conversa, o motivo e o resumo da passagem, para quem recebe continuar sem
 * reler tudo. Busca os eventos de atribuição da conversa; sem passagem com
 * resumo, não aparece nada. "Entendi" dispensa só nesta visita à conversa.
 */
export function CardPassagem({ slug }: { slug: string }) {
  const [evento, setEvento] = useState<EventoDelegacao | null>(null);
  const [dispensadoEm, setDispensadoEm] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    setEvento(null);
    setDispensadoEm(null);
    fetch(`/api/atendimento/atribuicao?slug=${encodeURIComponent(slug)}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { eventos?: EventoDelegacao[] } | null) => {
        if (!alive || !Array.isArray(d?.eventos)) return;
        const ultima = [...d.eventos]
          .reverse()
          .find((e) => e.tipo === "delegar" && (e.resumo?.trim() || e.nota?.trim()));
        if (ultima) setEvento(ultima);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [slug]);

  if (!evento || dispensadoEm === evento.ts) return null;
  const resumo = evento.resumo?.trim() || evento.nota?.trim() || "";
  const quando = Number.isFinite(Date.parse(evento.ts))
    ? new Date(evento.ts).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })
    : "";

  return (
    <div className="border-b border-line px-5 py-3">
      <div className="rounded-control border border-line-2 bg-surface p-3">
        <div className="flex flex-wrap items-center gap-1.5 text-[12.5px]">
          <span className="font-semibold text-fg">Passagem de {evento.porNome ?? evento.por ?? "colega"}</span>
          {evento.motivo && (
            <span className="inline-flex items-center rounded-tag border border-line-2 px-1.5 py-[1px] text-[11.5px] text-fg-dim">
              {evento.motivo}
            </span>
          )}
          {quando && <span className="text-fg-faint">{quando}</span>}
          <Button size="sm" variant="ghost" className="ml-auto min-h-10 sm:min-h-0" onClick={() => setDispensadoEm(evento.ts)}>
            Entendi
          </Button>
        </div>
        <p className="mt-1.5 text-[12.5px] leading-relaxed whitespace-pre-wrap text-fg-soft">{resumo}</p>
      </div>
    </div>
  );
}
