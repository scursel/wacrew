import type { ReactNode } from "react";
import { cn, Icone, type NomeIcone } from "./ui";

/** Tela centralizada das páginas de erro e de não encontrado, no mesmo desenho do centro vazio da Caixa. */
export function TelaAviso({
  icone,
  titulo,
  texto,
  inicio = "/",
  acao,
}: {
  icone: NomeIcone;
  titulo: string;
  texto: string;
  inicio?: string;
  /** Ação principal; com ela, o link para o início fica em segundo plano. */
  acao?: ReactNode;
}) {
  return (
    <div className="grid min-h-full flex-1 place-items-center bg-bg px-8 py-12">
      <div className="max-w-[40ch] text-center">
        <span className="mx-auto grid h-12 w-12 place-items-center rounded-card border border-line bg-surface text-fg-faint [box-shadow:var(--shadow-card)]">
          <Icone nome={icone} tamanho={22} />
        </span>
        <h1 className="mt-4 text-[15px] font-semibold text-fg">{titulo}</h1>
        <p className="mt-1.5 text-[13.5px] leading-relaxed text-fg-dim">{texto}</p>
        <div className="mt-5 flex flex-wrap justify-center gap-2">
          {acao}
          {/* Link comum: o proxy só redireciona o atendente de "/" para /atendimento numa navegação de página inteira. */}
          <a
            href={inicio}
            className={cn(
              "focus-ring inline-flex h-8 shrink-0 select-none items-center justify-center rounded-control border px-3 text-[13px] font-medium leading-none transition-colors max-[860px]:h-10",
              acao
                ? "border-line-2 bg-surface text-fg hover:border-fg-mute hover:bg-elevated"
                : "border-ink bg-ink text-on-ink hover:bg-ink/85",
            )}
          >
            Voltar ao início
          </a>
        </div>
      </div>
    </div>
  );
}
