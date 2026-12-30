import type { Metadata } from "next";
import { TelaAviso } from "./components/TelaAviso";

export const metadata: Metadata = { title: "Não encontrado" };

/** Serve para endereço errado e para o notFound() de uma conversa que não existe. */
export default function NaoEncontrado() {
  return (
    <TelaAviso
      icone="search"
      titulo="Não encontramos o que você procura"
      texto="Esta página ou conversa não existe, mudou de endereço ou não está disponível para você."
    />
  );
}
