"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { jobCsatPendente } from "@/lib/caixa-atualizacao";
import type { JobPainel } from "@/lib/jobs";
import { useRotas } from "../RotasPainel";
import { Button } from "../ui";
import { useCaixaConfirmacao } from "./contexto-caixa";
import { invalidarLeituras, lerJsonCompartilhado } from "./leitura-compartilhada";

/**
 * Card "Pedir avaliação ao cliente" (CSAT, F7): aparece quando o encerramento
 * criou a pergunta em modo confirmar (`aguardando_aprovacao`). Aprovar só muda
 * o job para `agendada` — quem envia é o coletor pela fila humanizada; nada
 * sai daqui direto. Dispensar encerra o job sem perguntar.
 */
export function CardPedirAvaliacao({ slug, aoMudar }: { slug: string; aoMudar?: () => void }) {
  const rotas = useRotas();
  const caixaCtx = useCaixaConfirmacao();
  const [job, setJob] = useState<JobPainel | null>(null);
  const [decidindo, setDecidindo] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const url =
    rotas.modo === "atendimento"
      ? `/api/atendimento/jobs?chave=${encodeURIComponent(slug)}`
      : `/api/jobs?estado=aguardando_aprovacao`;

  const ler = useCallback(
    (forcar: boolean) =>
      lerJsonCompartilhado<{ jobs?: JobPainel[] }>(url, { ttlMs: 0, forcar })
        .then((d) => {
          if (!d || !Array.isArray(d.jobs)) {
            setErro("Não foi possível verificar o pedido de avaliação.");
            return;
          }
          setErro(null);
          setJob(jobCsatPendente(d.jobs, slug));
        })
        .catch(() => {
          setErro("Não foi possível verificar o pedido de avaliação.");
        }),
    [url, slug],
  );

  useEffect(() => {
    setJob(null);
    setErro(null);
    void ler(false);
  }, [slug, rotas.modo, ler]);

  // O9: resolver confirmado nesta tela pode ter criado o job de CSAT no servidor —
  // invalida a leitura e relê na hora (sem recriar job nenhum: aqui nunca se cria).
  const overlay = caixaCtx?.overlays[slug];
  const resolvidoMsVisto = useRef(0);
  const resolvidoEm = overlay?.resolvidoEm;
  const confirmadoEmMs = overlay?.confirmadoEmMs ?? 0;
  useEffect(() => {
    if (!resolvidoEm || confirmadoEmMs <= resolvidoMsVisto.current) return;
    resolvidoMsVisto.current = confirmadoEmMs;
    invalidarLeituras("/api/jobs");
    invalidarLeituras("/api/atendimento/jobs");
    void ler(true);
  }, [resolvidoEm, confirmadoEmMs, ler]);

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
      invalidarLeituras("/api/jobs");
      invalidarLeituras("/api/atendimento/jobs");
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
