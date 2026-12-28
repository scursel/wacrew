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
 * Gravações em série (uma por vez); o painel só atualiza após confirmação do
 * servidor; falha reverte a seleção.
 */
export function EditorEtiquetas({
  slug,
  atuais,
  conhecidas,
  modoAtendimento = false,
  emDialogo = false,
  onSalvo,
  onFechar,
}: {
  slug: string;
  atuais: string[];
  conhecidas: string[];
  modoAtendimento?: boolean;
  /** Dentro do menu da conversa só grava ao confirmar. */
  emDialogo?: boolean;
  onSalvo: (etiquetas: string[]) => void;
  onFechar: () => void;
}) {
  const [selecao, setSelecao] = useState<string[]>(atuais);
  const [nova, setNova] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);
  const opcoes = [...new Set([...conhecidas, ...selecao])];
  const ref = useRef<HTMLDivElement>(null);
  const fechar = useRef(onFechar);
  fechar.current = onFechar;
  const filaRef = useRef<Promise<void>>(Promise.resolve());
  const selecaoRef = useRef(selecao);
  selecaoRef.current = selecao;

  useEffect(() => {
    if (!emDialogo) setSelecao(atuais);
  }, [slug, atuais, emDialogo]);

  // Fecha com clique fora do bloco do editor (o pai, que também tem o botão que o abriu: esse
  // botão continua alternando) e com Esc de qualquer lugar. Abrir o editor de outra linha fecha este.
  useEffect(() => {
    if (emDialogo) return;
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
  }, [emDialogo]);

  function selecionar(lista: string[]) {
    if (emDialogo) setSelecao(lista);
    else salvar(lista);
  }

  function salvar(lista: string[]) {
    const anterior = selecaoRef.current;
    setSelecao(lista);
    setErro(null);
    setSalvando(true);
    const url = modoAtendimento ? "/api/atendimento/etiquetas" : "/api/triage";
    const body = modoAtendimento ? { slug, etiquetas: lista } : { action: "etiquetas", slug, value: lista };
    filaRef.current = filaRef.current
      .catch(() => undefined)
      .then(async () => {
        try {
          const res = await fetch(url, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
          });
          if (!res.ok) throw new Error("falha ao salvar etiqueta");
          onSalvo(lista);
        } catch {
          setSelecao(anterior);
          setErro("Não foi possível salvar a etiqueta. Tente de novo.");
        } finally {
          setSalvando(false);
        }
      });
  }

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: só impede o clique de chegar à linha
    <div
      ref={ref}
      className={emDialogo ? "min-w-0" : "absolute top-full left-0 z-20 mt-1 w-64 rounded-card border border-line bg-surface p-2 [box-shadow:var(--float)]"}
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
              aria-label={ativa ? `Remover etiqueta ${et}` : `Adicionar etiqueta ${et}`}
              title={ativa ? `Remover etiqueta ${et}` : `Adicionar etiqueta ${et}`}
              disabled={salvando}
              onClick={() => selecionar(ativa ? selecao.filter((x) => x !== et) : [...selecao, et])}
              className={`inline-flex items-center rounded-full transition-opacity max-[860px]:min-h-10 disabled:opacity-50 ${ativa ? "" : "opacity-45 hover:opacity-80"}`}
            >
              <Etiqueta nome={et} tamanho="sm" comIndicadorRemover={ativa} />
            </button>
          );
        })}
        {opcoes.length === 0 && (
          <span className="text-xs text-fg-faint">nenhuma etiqueta ainda — crie abaixo</span>
        )}
      </div>
      {selecao.length > 0 && (
        <div className="mb-2 flex justify-end">
          <button
            type="button"
            disabled={salvando}
            onClick={() => selecionar([])}
            className="text-[11.5px] text-fg-faint transition-colors hover:text-fg disabled:opacity-50"
          >
            Remover todas
          </button>
        </div>
      )}
      {erro && (
        <p role="alert" className="mb-2 text-[12px] text-danger">
          {erro}
        </p>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const nome = nova.trim();
          if (salvando) return;
          if (emDialogo) {
            const novas = nome.split(",").map((t) => t.trim().replace(/^#/, "").trim()).filter(Boolean);
            salvar([...new Set([...selecao, ...novas])]);
            return;
          }
          if (!nome) return;
          setNova("");
          void salvar([...new Set([...selecao, nome])]);
        }}
        className="flex gap-1"
      >
        <input
          value={nova}
          onChange={(e) => setNova(e.target.value)}
          name="tags"
          aria-label="Nova etiqueta"
          placeholder={emDialogo ? "Adicionar etiquetas, separadas por vírgula" : "Nova etiqueta…"}
          disabled={salvando}
          className="min-h-7 min-w-0 flex-1 rounded-control border border-line bg-surface-2 px-2 py-1 text-xs text-fg max-[860px]:min-h-10"
        />
        <button
          type="submit"
          disabled={salvando}
          className="min-h-7 rounded-control border border-line px-2 py-1 text-xs text-fg-dim hover:text-fg max-[860px]:min-h-10 max-[860px]:min-w-10 disabled:opacity-50"
        >
          {emDialogo ? "Salvar" : "+"}
        </button>
      </form>
    </div>
  );
}
