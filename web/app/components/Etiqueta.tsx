"use client";

import { useEffect, useRef, useState } from "react";
import { corDoMatiz, matizDaEtiqueta } from "@/lib/aparencia";
import { Etiqueta } from "./ui/Etiqueta";

/** Cor do ponto da etiqueta como valor CSS (use em style={{ background }}). */
export function corDoPonto(nome: string): string {
  return corDoMatiz(matizDaEtiqueta(nome));
}

/**
 * Editor inline: chips atuais + conhecidos (toggle) + campo pra criar nova.
 * Salva via /api/triage e devolve a lista nova pro card atualizar otimista.
 */
export function EditorEtiquetas({
  slug,
  atuais,
  conhecidas,
  modoAtendimento = false,
  onSalvo,
  onFechar,
}: {
  slug: string;
  atuais: string[];
  conhecidas: string[];
  modoAtendimento?: boolean;
  onSalvo: (etiquetas: string[]) => void;
  onFechar: () => void;
}) {
  const [selecao, setSelecao] = useState<string[]>(atuais);
  const [nova, setNova] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const opcoes = [...new Set([...conhecidas, ...selecao])];
  const ref = useRef<HTMLDivElement>(null);
  const fechar = useRef(onFechar);
  fechar.current = onFechar;

  // Fecha com clique fora do bloco do editor (o pai, que também tem o botão que o abriu: esse
  // botão continua alternando) e com Esc de qualquer lugar. Abrir o editor de outra linha fecha este.
  useEffect(() => {
    const zona = ref.current?.parentElement ?? ref.current;
    const fora = (e: PointerEvent) => {
      if (zona && !zona.contains(e.target as Node)) fechar.current();
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape") fechar.current();
    };
    document.addEventListener("pointerdown", fora);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("pointerdown", fora);
      document.removeEventListener("keydown", esc);
    };
  }, []);

  async function salvar(lista: string[]) {
    const anterior = selecao;
    setSelecao(lista);
    onSalvo(lista);
    setErro(null);
    const url = modoAtendimento ? "/api/atendimento/etiquetas" : "/api/triage";
    const body = modoAtendimento ? { slug, etiquetas: lista } : { action: "etiquetas", slug, value: lista };
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error("falha ao salvar etiqueta");
    } catch {
      // Falha nunca silenciosa: desfaz o otimista e avisa na hora.
      setSelecao(anterior);
      onSalvo(anterior);
      setErro("Não foi possível salvar a etiqueta. Tente de novo.");
    }
  }

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: só impede o clique de chegar à linha
    <div
      ref={ref}
      className="absolute top-full left-0 z-20 mt-1 w-64 rounded-card border border-line bg-surface p-2 [box-shadow:var(--float)]"
      onClick={(e) => e.stopPropagation()}
    >
      <div className="mb-2 flex flex-wrap gap-1">
        {opcoes.map((et) => {
          const ativa = selecao.includes(et);
          return (
            <button
              key={et}
              type="button"
              aria-pressed={ativa}
              onClick={() => void salvar(ativa ? selecao.filter((x) => x !== et) : [...selecao, et])}
              className={`inline-flex items-center rounded-full transition-opacity max-[860px]:min-h-10 ${ativa ? "" : "opacity-45 hover:opacity-80"}`}
            >
              <Etiqueta nome={et} tamanho="sm" />
            </button>
          );
        })}
        {opcoes.length === 0 && (
          <span className="text-xs text-fg-faint">nenhuma etiqueta ainda — crie abaixo</span>
        )}
      </div>
      {erro && (
        <p role="alert" className="mb-2 text-[12px] text-danger">
          {erro}
        </p>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const nome = nova.trim();
          if (!nome) return;
          setNova("");
          void salvar([...new Set([...selecao, nome])]);
        }}
        className="flex gap-1"
      >
        <input
          value={nova}
          onChange={(e) => setNova(e.target.value)}
          placeholder="Nova etiqueta…"
          className="min-h-7 min-w-0 flex-1 rounded-control border border-line bg-surface-2 px-2 py-1 text-xs text-fg max-[860px]:min-h-10"
        />
        <button
          type="submit"
          className="min-h-7 rounded-control border border-line px-2 py-1 text-xs text-fg-dim hover:text-fg max-[860px]:min-h-10 max-[860px]:min-w-10"
        >
          +
        </button>
      </form>
    </div>
  );
}
