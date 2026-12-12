"use client";

import { useEffect, useState } from "react";
import type { JobPainel } from "@/lib/jobs";
import { useRotas } from "../RotasPainel";
import { Button } from "../ui";

/**
 * Card "Pedir avaliação ao cliente" (CSAT, F7): aparece quando o encerramento
 * criou a pergunta em modo confirmar (`aguardando_aprovacao`). Aprovar só muda
 * o job para `agendada` — quem envia é o coletor pela fila humanizada; nada
 * sai daqui direto. Dispensar encerra o job sem perguntar.
 */
export function CardPedirAvaliacao({ slug, aoMudar }: { slug: string; aoMudar?: () => void }) {
  const rotas = useRotas();
  const [job, setJob] = useState<JobPainel | null>(null);
  const [decidindo, setDecidindo] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    setJob(null);
    setErro(null);
    const url =
      rotas.modo === "atendimento"
        ? `/api/atendimento/jobs?chave=${encodeURIComponent(slug)}`
        : `/api/jobs?estado=aguardando_aprovacao`;
    fetch(url, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { jobs?: JobPainel[] } | null) => {
        if (!alive) return;
        if (!d || !Array.isArray(d.jobs)) {
          setErro("Não foi possível verificar o pedido de avaliação.");
          return;
        }
        const achado =
          d.jobs.find((j) => j.tipo === "csat" && j.estado === "aguardando_aprovacao" && (j.slug === slug || j.chave === slug)) ??
          null;
        if (achado) setJob(achado);
      })
      .catch(() => {
        if (alive) setErro("Não foi possível verificar o pedido de avaliação.");
      });
    return () => {
      alive = false;
    };
  }, [slug, rotas.modo]);

  async function decidir(acao: "aprovar" | "dispensar") {
    if (!job || decidindo) return;
    setDecidindo(true);
    setErro(null);
    try {
      const url = rotas.modo === "atendimento" ? "/api/atendimento/jobs" : "/api/jobs";
      const corpo =
        rotas.modo === "atendimento" ? { id: job.id, acao, chave: slug } : { id: job.id, acao };
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(corpo),
      });
      if (!res.ok) throw new Error("falha");
      setJob(null);
      aoMudar?.();
    } catch {
      setErro("Não foi possível salvar a decisão. Tente de novo.");
    } finally {
      setDecidindo(false);
    }
  }

  if (!job && !erro) return null;
  if (!job) {
    return (
      <div className="border-b border-line px-5 py-3">
        <p role="alert" className="text-[12.5px] text-danger">
          {erro}
        </p>
      </div>
    );
  }

  return (
    <div className="border-b border-line px-5 py-3">
      <div className="rounded-control border border-line-2 bg-surface p-3">
        <p className="text-[12.5px] font-semibold text-fg">Pedir avaliação ao cliente</p>
        <p className="mt-1 text-[12.5px] leading-relaxed whitespace-pre-wrap text-fg-soft">{job.texto}</p>
        {erro && (
          <p role="alert" className="mt-1.5 text-[12px] text-danger">
            {erro}
          </p>
        )}
        <div className="mt-2 flex flex-wrap gap-1.5">
          <Button size="sm" disabled={decidindo} onClick={() => void decidir("aprovar")}>
            Aprovar e enviar
          </Button>
          <Button size="sm" variant="ghost" className="min-h-10 sm:min-h-0" disabled={decidindo} onClick={() => void decidir("dispensar")}>
            Dispensar
          </Button>
        </div>
      </div>
    </div>
  );
}
