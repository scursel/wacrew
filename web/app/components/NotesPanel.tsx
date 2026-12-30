"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { horaCurta } from "@/lib/caixa";

type SaveStatus = "idle" | "saving" | "saved" | "error";

export interface Notas {
  valor: string;
  mudar: (texto: string) => void;
  status: SaveStatus;
  /** ISO do último salvamento nesta sessão. */
  salvoEm: string | null;
}

/** Leitura só aplica se nenhuma edição ocorreu desde o início do GET. */
export function leituraNotasAindaValida(edicaoAoIniciar: number, edicaoAtual: number): boolean {
  return edicaoAoIniciar === edicaoAtual;
}

/**
 * Notas livres do cliente (mini-CRM): carrega do /api/triage e salva sozinho
 * ~600 ms depois de parar de digitar. Troca/desmonte despacha a alteração
 * pendente para o slug original pela mesma fila (sem POST concorrente);
 * qualquer edição invalida leituras já iniciadas, mesmo após save ok.
 */
export function useNotas(slug: string, ativo = true): Notas {
  const [valor, setValor] = useState("");
  const [status, setStatus] = useState<SaveStatus>("idle");
  const [salvoEm, setSalvoEm] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendenteRef = useRef<{ slug: string; texto: string } | null>(null);
  const emVooRef = useRef<{ slug: string; texto: string } | null>(null);
  const slugRef = useRef(slug);
  const edicaoSeq = useRef(0);
  const filaSalvar = useRef<Promise<void>>(Promise.resolve());

  const salvarEm = useCallback(async (slugAlvo: string, nota: string) => {
    // Dedup: já há POST em voo com o mesmo conteúdo.
    if (emVooRef.current?.slug === slugAlvo && emVooRef.current.texto === nota) {
      if (pendenteRef.current?.slug === slugAlvo && pendenteRef.current.texto === nota) {
        pendenteRef.current = null;
      }
      return;
    }
    if (slugRef.current === slugAlvo) setStatus("saving");
    const passo = filaSalvar.current
      .catch(() => undefined)
      .then(async () => {
        // Outro save mais novo já foi enfileirado para outro texto do mesmo slug.
        const pendenteAgora = pendenteRef.current;
        if (pendenteAgora && pendenteAgora.slug === slugAlvo && pendenteAgora.texto !== nota) {
          return;
        }
        emVooRef.current = { slug: slugAlvo, texto: nota };
        try {
          const res = await fetch("/api/triage", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "note", slug: slugAlvo, value: nota }),
          });
          const data = (await res.json()) as { ok?: boolean; error?: string };
          if (!res.ok || !data.ok) throw new Error(data.error ?? "falha ao salvar");
          if (pendenteRef.current?.slug === slugAlvo && pendenteRef.current.texto === nota) {
            pendenteRef.current = null;
          }
          if (slugRef.current === slugAlvo) {
            setStatus("saved");
            setSalvoEm(new Date().toISOString());
          }
        } catch {
          if (slugRef.current === slugAlvo) setStatus("error");
          throw new Error("falha ao salvar nota");
        } finally {
          if (emVooRef.current?.slug === slugAlvo && emVooRef.current.texto === nota) {
            emVooRef.current = null;
          }
        }
      });
    filaSalvar.current = passo.catch(() => undefined);
    await passo.catch(() => undefined);
  }, []);

  const despacharPendente = useCallback(() => {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    const pendente = pendenteRef.current;
    if (!pendente) return;
    void salvarEm(pendente.slug, pendente.texto);
  }, [salvarEm]);

  useEffect(() => {
    if (!ativo) return;
    const edicaoAoIniciar = edicaoSeq.current;
    let alive = true;
    // Troca de conversa: grava o rascunho do slug que está saindo (mesma fila).
    despacharPendente();
    slugRef.current = slug;
    setStatus("idle");
    fetch("/api/triage", { cache: "no-store" })
      .then((r) => r.json())
      .then((t: { notes?: Record<string, string> }) => {
        if (!alive) return;
        // Qualquer edição desde o início do GET invalida — inclusive após POST ok.
        if (!leituraNotasAindaValida(edicaoAoIniciar, edicaoSeq.current)) return;
        if (pendenteRef.current?.slug === slug) return;
        setValor(t.notes?.[slug] ?? "");
      })
      .catch(() => {
        /* painel reiniciando: o campo fica vazio */
      });
    return () => {
      alive = false;
    };
  }, [slug, ativo, despacharPendente]);

  const mudar = useCallback(
    (texto: string) => {
      edicaoSeq.current += 1;
      setValor(texto);
      setStatus("saving");
      pendenteRef.current = { slug: slugRef.current, texto };
      if (timer.current) clearTimeout(timer.current);
      const slugAlvo = slugRef.current;
      timer.current = setTimeout(() => {
        timer.current = null;
        void salvarEm(slugAlvo, texto);
      }, 600);
    },
    [salvarEm],
  );

  // Desmonte: mesma fila, sem segundo fetch paralelo que possa gravar versão antiga por último.
  useEffect(() => {
    return () => {
      if (timer.current) {
        clearTimeout(timer.current);
        timer.current = null;
      }
      const pendente = pendenteRef.current;
      if (!pendente) return;
      void salvarEm(pendente.slug, pendente.texto);
    };
  }, [salvarEm]);

  return { valor, mudar, status, salvoEm };
}

/** Estado do salvamento, para o cabeçalho da seção ("salvo 14:02"). */
export function EstadoNotas({ notas }: { notas: Notas }) {
  if (notas.status === "idle") return null;
  if (notas.status === "error") return <span className="text-danger">erro ao salvar</span>;
  if (notas.status === "saving") return <span>salvando…</span>;
  return (
    <span>
      salvo <span className="font-mono tabular-nums">{horaCurta(notas.salvoEm)}</span>
    </span>
  );
}

export function NotesPanel({ notas, nome }: { notas: Notas; nome: string }) {
  return (
    <textarea
      value={notas.valor}
      onChange={(e) => notas.mudar(e.target.value)}
      rows={4}
      placeholder="Veículo, contato, prazos, o que importa para este cliente…"
      aria-label={`Notas sobre ${nome}`}
      className="focus-ring block min-h-[84px] w-full resize-y rounded-control border border-line bg-surface px-3 py-2.5 text-[13px] leading-normal text-fg placeholder:text-fg-mute"
    />
  );
}
