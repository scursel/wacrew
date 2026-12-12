import { cn } from "../ui";

/**
 * Selo da linha de WhatsApp (multi-linha): ponto na cor da linha + rótulo.
 * Só aparece com mais de uma linha na instalação — com 1 linha a tela é a
 * de hoje, sem selo nenhum. É um rótulo (não interativo), não um alvo.
 */
export function SeloLinha({
  rotulo,
  cor,
  className,
}: {
  rotulo: string;
  cor?: string | null;
  className?: string;
}) {
  return (
    <span
      title={`Conversa nesta linha: ${rotulo}`}
      className={cn(
        "inline-flex h-5 shrink-0 items-center gap-1 rounded-[5px] border border-line-2 px-1.5 text-[11.5px] font-medium text-fg-dim",
        className,
      )}
    >
      <span
        aria-hidden
        className="h-2 w-2 shrink-0 rounded-full"
        style={{ background: `var(--color-${cor ?? "accent"}, var(--color-accent))` }}
      />
      {rotulo}
    </span>
  );
}
