import type { NomeIcone } from "@/app/components/ui";

export type IdSecao =
  | "conexao"
  | "linhas"
  | "grupos"
  | "sincronizacao"
  | "notificacoes"
  | "modelos"
  | "transcricao"
  | "respostas"
  | "catalogo"
  | "expediente"
  | "time"
  | "webhooks";

/** Estado curto de uma seção, mostrado ao lado do nome na navegação ("21/201", "ligado"). */
export interface Resumo {
  texto: string;
  tom?: "ok" | "danger" | "accent";
}

export type AoResumir = (id: IdSecao, resumo: Resumo) => void;

/** Ordem da página. A navegação agrupa por `grupo`, na ordem em que os grupos aparecem. */
/** `href` leva para outra tela em vez de rolar até o card. */
/** `avancado`: seção técnica recolhida na tela (Modelos de IA, Transcrição, Webhooks). */
export const SECOES: Array<{
  id: IdSecao;
  rotulo: string;
  grupo: string;
  icone: NomeIcone;
  href?: string;
  avancado?: boolean;
}> = [
  { id: "conexao", rotulo: "Conexão", grupo: "WhatsApp", icone: "phone" },
  { id: "linhas", rotulo: "Linhas de WhatsApp", grupo: "WhatsApp", icone: "call" },
  { id: "grupos", rotulo: "Conversas acompanhadas", grupo: "WhatsApp", icone: "users", href: "/config/grupos" },
  { id: "notificacoes", rotulo: "Alertas do painel", grupo: "Notificações", icone: "bell" },
  { id: "respostas", rotulo: "Respostas prontas", grupo: "Atendimento", icone: "chat" },
  { id: "catalogo", rotulo: "Preços e serviços", grupo: "Atendimento", icone: "tag" },
  { id: "expediente", rotulo: "Horário de atendimento", grupo: "Atendimento", icone: "clock" },
  { id: "modelos", rotulo: "Modelos de IA", grupo: "Avançado", icone: "spark", avancado: true },
  { id: "transcricao", rotulo: "Transcrição", grupo: "Avançado", icone: "mic", avancado: true },
  { id: "webhooks", rotulo: "Webhooks", grupo: "Avançado", icone: "link", avancado: true },
];

/** Seções técnicas que moram dentro do bloco recolhido "Avançado". */
export const SECOES_AVANCADAS: ReadonlySet<IdSecao> = new Set(
  SECOES.filter((s) => s.avancado).map((s) => s.id),
);

/** Seções que mudaram para a tela de conversas acompanhadas: links antigos (/config#time) seguem para lá. */
export const MOVIDAS_PARA_GRUPOS: ReadonlySet<string> = new Set(["time", "sincronizacao"]);

/** Margem de rolagem dos cards: abaixo da barra parada no topo (e da faixa de seções no celular). */
export const ANCORA_CARD = "scroll-mt-8 max-[1020px]:scroll-mt-20";
