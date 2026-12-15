import { cn } from "./cn";

/** Pílula de não lidas. Em destaque (acento) quando há menção ou o chat não está silenciado. `tom="ok"` = msg nova (verde). */
export function Contador({
  n,
  destaque = false,
  tom,
  className,
}: {
  n: number;
  destaque?: boolean;
  tom?: "ok" | "accent" | "neutro";
  className?: string;
}) {
  if (!(n > 0)) return null;
  const estilo =
    tom === "ok"
      ? "bg-ok text-accent-ink"
      : tom === "accent" || (!tom && destaque)
        ? "bg-accent text-accent-ink"
        : "bg-elevated text-fg-dim";
  return (
    <span
      title={`${n} não ${n === 1 ? "lida" : "lidas"}`}
      className={cn(
        "inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 font-mono text-[11px] font-semibold tabular-nums leading-none",
        estilo,
        className,
      )}
    >
      {n > 99 ? "99+" : n}
    </span>
  );
}
