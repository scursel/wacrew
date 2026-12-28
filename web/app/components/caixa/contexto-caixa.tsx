"use client";

import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from "react";
import type { DadosFila } from "@/lib/caixa";
import type { RotasPainel } from "@/lib/rotas-painel";
import { checarSessao } from "../RotasPainel";
import { confirmacoesDeVisto, confirmarEm, type AlteracaoConfirmada } from "@/lib/caixa-atualizacao";

/**
 * Confirmações persistidas da Caixa, por chave (etapa 1 do plano de latência):
 * a ListaConversas aplica o overlay sobre a fila e a conversa aberta lê o
 * seu — os dois lados veem o mesmo estado confirmado sem um refresh global.
 * Fora da Caixa (contexto ausente), confirmar vira no-op e vale o snapshot.
 */
export interface ContextoCaixa {
  overlays: Readonly<Record<string, AlteracaoConfirmada>>;
  confirmar: (conf: AlteracaoConfirmada) => void;
  confirmarVarias: (confs: readonly AlteracaoConfirmada[]) => void;
  /** Aposenta overlays incorporados por uma leitura autoritativa posterior (só a versão combinada). */
  aposentar: (combinacao: Readonly<Record<string, number>>) => void;
  /** Último snapshot AUTORITATIVO da fila (outra aba, polling, SSE): a conversa aberta reconcilia com ele. */
  ultimaFila: DadosFila | null;
  publicarFila: (dados: DadosFila) => void;
}

const CaixaContexto = createContext<ContextoCaixa | null>(null);

export function useCaixaConfirmacao(): ContextoCaixa | null {
  return useContext(CaixaContexto);
}

export function CaixaConfirmacaoProvider({ children }: { children: ReactNode }) {
  const [overlays, setOverlays] = useState<Record<string, AlteracaoConfirmada>>({});
  const [ultimaFila, setUltimaFila] = useState<DadosFila | null>(null);
  const versaoFilaRef = useRef(0);

  const publicarFila = useCallback((dados: DadosFila) => {
    const versao = dados.leituraIniciadaEm;
    // Mesma leitura republicada com overlay novo vale (o snapshot efetivo mudou);
    // leitura mais antiga que a já publicada, nunca.
    if (versao === undefined || versao < versaoFilaRef.current) return;
    versaoFilaRef.current = versao;
    setUltimaFila(dados);
  }, []);

  const confirmar = useCallback((conf: AlteracaoConfirmada) => {
    setOverlays((prev) => confirmarEm(prev, conf));
  }, []);

  const confirmarVarias = useCallback((confs: readonly AlteracaoConfirmada[]) => {
    if (confs.length === 0) return;
    setOverlays((prev) => confs.reduce((acc, c) => confirmarEm(acc, c), prev));
  }, []);

  const aposentar = useCallback((combinacao: Readonly<Record<string, number>>) => {
    setOverlays((prev) => {
      let mudou = false;
      const next = { ...prev };
      for (const [chave, ms] of Object.entries(combinacao)) {
        if (next[chave] && next[chave].confirmadoEmMs === ms) {
          delete next[chave];
          mudou = true;
        }
      }
      return mudou ? next : prev;
    });
  }, []);

  const valor = useMemo<ContextoCaixa>(
    () => ({ overlays, confirmar, confirmarVarias, aposentar, ultimaFila, publicarFila }),
    [overlays, confirmar, confirmarVarias, aposentar, ultimaFila, publicarFila],
  );
  return <CaixaContexto.Provider value={valor}>{children}</CaixaContexto.Provider>;
}

/** Mesmo contrato de visto no menu, no re-clique e ao abrir a conversa. */
export async function registrarVisto(slug: string, rotas: RotasPainel) {
  const v = rotas.visto(slug, new Date().toISOString());
  const res = checarSessao(await fetch(v.url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(v.body),
  }), rotas);
  const confs = res.ok && confirmacoesDeVisto(await res.json().catch(() => null), slug);
  if (!confs) throw new Error("Não foi possível marcar a conversa como lida.");
  return confs;
}
