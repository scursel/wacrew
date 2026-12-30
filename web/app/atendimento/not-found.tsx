import { TelaAviso } from "@/app/components/TelaAviso";

/** Dentro do layout da equipe: mantém o menu e a fila quando a conversa não existe ou não está liberada. */
export default function NaoEncontrado() {
  return (
    <TelaAviso
      icone="search"
      titulo="Não encontramos esta conversa"
      texto="Ela não existe ou não está disponível para você."
      inicio="/atendimento"
    />
  );
}
