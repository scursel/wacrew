"use client";

import { TelaAviso } from "./components/TelaAviso";
import { Button } from "./components/ui";

/** Os detalhes do erro ficam fora da tela. */
export default function Erro({ retry }: { error: unknown; retry: () => void }) {
  return (
    <TelaAviso
      icone="alert"
      titulo="Algo deu errado"
      texto="Não foi possível abrir esta página agora. Tente de novo em instantes."
      acao={<Button onClick={() => retry()}>Tentar de novo</Button>}
    />
  );
}
