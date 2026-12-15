import type { CSSProperties } from "react";
import { corDoMatiz, matizDaEtiqueta } from "@/lib/aparencia";
import { cn } from "./cn";
import { Icone } from "./Icone";

/** Pílula com ponto de cor fixa por etiqueta (Bug, Contrato, Proposta…); as outras ganham cor pelo nome. */
export function Etiqueta({
  nome,
  tamanho = "md",
  className,
  onRemover,
  removerDesabilitado = false,
  comIndicadorRemover = false,
}: {
  nome: string;
  tamanho?: "sm" | "md";
  className?: string;
  onRemover?: () => void;
  removerDesabilitado?: boolean;
  /** Mostra um "x" decorativo quando a própria pílula já está dentro de um botão de toggle. */
  comIndicadorRemover?: boolean;
}) {
  return (
    <span
      style={{ "--hue": corDoMatiz(matizDaEtiqueta(nome)) } as CSSProperties}
      className={cn(
        "etiqueta",
        tamanho === "sm" && "etiqueta-sm",
        onRemover && "pr-1 max-[860px]:h-8 max-[860px]:pl-2.5 max-[860px]:pr-1",
        className,
      )}
    >
      {nome}
      {onRemover ? (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onRemover();
          }}
          disabled={removerDesabilitado}
          aria-label={`Remover etiqueta ${nome}`}
          title={`Remover etiqueta ${nome}`}
          className="-mr-0.5 inline-flex h-4 w-4 items-center justify-center rounded-full text-fg-faint transition-colors hover:bg-surface-2 hover:text-fg focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-50 max-[860px]:h-6 max-[860px]:w-6"
        >
          <Icone nome="x" tamanho={10} />
        </button>
      ) : comIndicadorRemover ? (
        <Icone nome="x" tamanho={10} className="text-fg-faint" />
      ) : null}
    </span>
  );
}
