"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { CorpoPagina, Grade12, Icone, cn } from "@/app/components/ui";
import { secaoAtiva } from "@/lib/secao-ativa";
import { ConexaoCard } from "./ConexaoCard";
import { LinhasCard } from "./LinhasCard";
import { ExpedienteCard } from "./ExpedienteCard";
import { GruposAtalhoCard } from "./GruposAtalhoCard";
import { ModelosCard } from "./ModelosCard";
import { NavSecoes } from "./NavSecoes";
import { NotificacoesCard } from "./NotificacoesCard";
import { CatalogoCard } from "./CatalogoCard";
import { RespostasProntasCard } from "./RespostasProntasCard";
import { type IdSecao, MOVIDAS_PARA_GRUPOS, type Resumo, SECOES, SECOES_AVANCADAS } from "./secoes";
import { TranscricaoCard } from "./TranscricaoCard";
import { WebhooksCard } from "./WebhooksCard";

/** Configurações: navegação por seção à esquerda (faixa no topo no celular) e um card por seção. */
export function ConfigView() {
  const rolagem = useRef<HTMLDivElement>(null);
  const cardsRef = useRef<HTMLDivElement>(null);
  const router = useRouter();
  const [ativa, setAtiva] = useState<IdSecao>("conexao");
  const [resumos, setResumos] = useState<Partial<Record<IdSecao, Resumo>>>({});
  // Ajustes técnicos (modelos de IA, transcrição, webhooks) moram recolhidos:
  // o dono de loja não precisa deles no dia a dia.
  const [avancadoAberto, setAvancadoAberto] = useState(false);

  const resumir = useCallback((id: IdSecao, r: Resumo) => {
    setResumos((prev) => (prev[id]?.texto === r.texto && prev[id]?.tom === r.tom ? prev : { ...prev, [id]: r }));
  }, []);

  const irPara = useCallback((id: IdSecao) => {
    const executar = () => {
      const alvo = document.getElementById(id);
      if (!alvo) return;
      const reduzir = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      alvo.scrollIntoView({ behavior: reduzir ? "auto" : "smooth", block: "start" });
      // O foco vai junto, como num link de âncora comum: o Tab seguinte continua dentro da seção.
      if (!alvo.hasAttribute("tabindex")) alvo.setAttribute("tabindex", "-1");
      alvo.focus({ preventScroll: true });
      window.history.replaceState(null, "", `#${id}`);
      setAtiva(id);
    };
    if (SECOES_AVANCADAS.has(id)) {
      // A seção está recolhida: abre o bloco e rola quando os cards montarem.
      setAvancadoAberto(true);
      requestAnimationFrame(() => requestAnimationFrame(executar));
    } else {
      executar();
    }
  }, []);

  // A seção marcada acompanha a rolagem (e a mudança de tamanho dos cards ao carregar).
  useEffect(() => {
    const el = rolagem.current;
    if (!el) return;
    let quadro = 0;
    const medir = () => {
      quadro = 0;
      const base = el.getBoundingClientRect().top - el.scrollTop;
      // Seção que é link para outra tela não vira "atual": quem rola ainda está em Configurações.
      const posicoes = SECOES.filter((s) => !s.href && (avancadoAberto || !s.avancado)).flatMap((s) => {
        const alvo = document.getElementById(s.id);
        return alvo ? [{ id: s.id, topo: alvo.getBoundingClientRect().top - base }] : [];
      });
      const id = secaoAtiva(posicoes, { topo: el.scrollTop, altura: el.clientHeight, total: el.scrollHeight });
      if (id) setAtiva(id as IdSecao);
    };
    const agendar = () => {
      if (!quadro) quadro = requestAnimationFrame(medir);
    };
    agendar();
    el.addEventListener("scroll", agendar, { passive: true });
    window.addEventListener("resize", agendar);

    const cards = cardsRef.current;
    let observador: ResizeObserver | undefined;
    if (cards && typeof ResizeObserver !== "undefined") {
      observador = new ResizeObserver(agendar);
      observador.observe(cards);
    }

    return () => {
      el.removeEventListener("scroll", agendar);
      window.removeEventListener("resize", agendar);
      observador?.disconnect();
      cancelAnimationFrame(quadro);
    };
  }, [avancadoAberto]);

  // Link direto para uma seção (/config#modelos). As que mudaram de tela (/config#time) seguem para lá.
  useEffect(() => {
    const id = decodeURIComponent(window.location.hash.slice(1));
    if (MOVIDAS_PARA_GRUPOS.has(id)) {
      router.replace(`/config/grupos#${id}`);
      return;
    }
    if (!SECOES.some((s) => s.id === id)) return;
    if (SECOES_AVANCADAS.has(id as IdSecao)) {
      setAvancadoAberto(true);
      requestAnimationFrame(() =>
        requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView({ block: "start" })),
      );
    } else {
      document.getElementById(id)?.scrollIntoView({ block: "start" });
    }
  }, [router]);

  // Cliques em âncoras internas (#modelos, #conexao…) rolam suavemente pela mesma rota.
  useEffect(() => {
    const cards = cardsRef.current;
    if (!cards) return;
    const aoClicar = (e: MouseEvent) => {
      const alvo = (e.target as Element | null)?.closest?.("a[href^='#']");
      if (!alvo) return;
      const href = alvo.getAttribute("href");
      if (!href || href.length < 2) return;
      const id = decodeURIComponent(href.slice(1)) as IdSecao;
      if (!SECOES.some((s) => s.id === id)) return;
      e.preventDefault();
      irPara(id);
    };
    cards.addEventListener("click", aoClicar);
    return () => cards.removeEventListener("click", aoClicar);
  }, [irPara]);

  return (
    <CorpoPagina ref={rolagem}>
      <div className="flex flex-col gap-4 min-[1021px]:grid min-[1021px]:max-w-[1160px] min-[1021px]:grid-cols-[224px_minmax(0,1fr)] min-[1021px]:items-start min-[1021px]:gap-8">
        <NavSecoes ativa={ativa} resumos={resumos} aoIr={irPara} />
        <div ref={cardsRef}>
          <Grade12>
            <ConexaoCard aoResumir={resumir} />
            <LinhasCard />
            <GruposAtalhoCard aoResumir={resumir} />
            <NotificacoesCard aoResumir={resumir} />
            <RespostasProntasCard aoResumir={resumir} />
            <CatalogoCard aoResumir={resumir} />
            <ExpedienteCard aoResumir={resumir} />
          </Grade12>
          <div className="mt-4 overflow-hidden rounded-card border border-line bg-surface">
            <button
              type="button"
              aria-expanded={avancadoAberto}
              onClick={() => setAvancadoAberto((v) => !v)}
              className="flex w-full items-center gap-2 px-4 py-3 text-left transition-colors hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-accent"
            >
              <Icone
                nome="chev-d"
                tamanho={14}
                className={cn("shrink-0 text-fg-faint transition-transform motion-reduce:transition-none", !avancadoAberto && "-rotate-90")}
              />
              <span className="text-[13px] font-semibold text-fg">Avançado</span>
              <span className="min-w-0 truncate text-[12px] text-fg-faint">
                Modelos de IA, transcrição e integrações — só para quem administra o painel.
              </span>
            </button>
            {avancadoAberto && (
              <div className="border-t border-line p-4">
                <Grade12>
                  <ModelosCard aoResumir={resumir} />
                  <TranscricaoCard aoResumir={resumir} />
                  <WebhooksCard aoResumir={resumir} />
                </Grade12>
              </div>
            )}
          </div>
        </div>
      </div>
    </CorpoPagina>
  );
}
