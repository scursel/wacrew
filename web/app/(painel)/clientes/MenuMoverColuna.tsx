"use client";

import { ItemMenu, MenuSuspenso, SecaoMenu } from "./MenuSuspenso";
import { IcColunas } from "./icones";

// Menu "Mover para..." de um cartão do quadro: move o cartão para outra
// coluna sem arrastar (teclado e celular). Reusa a mesma ação mover do
// arrastar-e-soltar.
export function MenuMoverColuna({
  colunas,
  atualId,
  onMover,
}: {
  colunas: { id: string; nome: string }[];
  atualId: string;
  onMover: (colunaId: string) => void;
}) {
  return (
    <MenuSuspenso
      rotulo="Mover cartão para outra coluna"
      conteudoGatilho={
        <>
          <IcColunas className="h-3 w-3" />
          Mover
        </>
      }
      classeGatilho="inline-flex h-6 items-center gap-1 rounded-full border border-line-strong px-2 text-[11px] font-medium text-fg-muted transition-colors hover:border-accent hover:text-fg focus-visible:outline-2 focus-visible:outline-accent"
      alinhar="direita"
      largura="w-56"
      dica="Mover para outra coluna"
    >
      {(fechar) => (
        <>
          <SecaoMenu>Mover para...</SecaoMenu>
          {colunas.map((coluna) => (
            <ItemMenu
              key={coluna.id}
              tipo="radio"
              marcado={coluna.id === atualId}
              aoEscolher={() => {
                if (coluna.id !== atualId) onMover(coluna.id);
                fechar();
              }}
            >
              {coluna.nome}
            </ItemMenu>
          ))}
        </>
      )}
    </MenuSuspenso>
  );
}
