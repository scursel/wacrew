import Link from "next/link";
import { type AbrirMenu, BotaoOpcoes, eventosMenu } from "../ui/MenuContexto";
import { Fragment } from "react";
import { type EstadoIa, type LinhaFila, quandoCurto } from "@/lib/caixa";
import { ROTULO_ETAPA_OFICINA, type EtapaOficina } from "@/lib/kanban";
import { AnelEspera, Avatar, Badge, Contador, Etiqueta, cn, Icone } from "../ui";
import { SeloLinha } from "./SeloLinha";

const selosAtendimento = {
  fila: { nome: "Fila", variante: "warn" },
  esperando: { nome: "Esperando", variante: "accent" },
  parada: { nome: "Parada", variante: "neutral" },
  adiada: { nome: "Adiada", variante: "warn" },
  resolvida: { nome: "Resolvida", variante: "neutral" },
} as const;

/** Estado da IA na linha: o rótulo em texto e os números em mono ("entregando 1/2"). */
export function EstadoDaIa({ ia, className }: { ia: EstadoIa; className?: string }) {
  const partes: Array<[string, boolean]> =
    ia.tipo === "entregando"
      ? [["entregando", false], [`${ia.atual}/${ia.total}`, true]]
      : ia.tipo === "agendado"
        ? [["agendado", false], [ia.hora, true]]
        : [["espera seu OK", false]];
  const titulo =
    ia.tipo === "entregando"
      ? `A IA está entregando a resposta: ${ia.enviados} de ${ia.total} ${ia.total === 1 ? "balão saiu" : "balões saíram"}`
      : ia.tipo === "agendado"
        ? `Resposta da IA agendada: começa a digitar às ${ia.hora}`
        : `A triagem preparou uma pergunta para o cliente; responda "ok ${ia.n}" no seu WhatsApp para enviar`;
  return (
    <span title={titulo} className={cn("inline-flex items-center gap-1.5 whitespace-nowrap text-[12.5px] font-medium leading-none text-id-ia", className)}>
      <Icone nome="spark" tamanho={14} />
      {partes.map(([t, num], i) => (
        <Fragment key={t}>
          {i > 0 && " "}
          <span className={num ? "font-mono tabular-nums" : undefined}>{t}</span>
        </Fragment>
      ))}
    </span>
  );
}

/**
 * Uma linha da fila: avatar, nome com uma etiqueta (ou "menção"), espera ou
 * estado da IA, prévia "Fulano: texto", não lidas e, embaixo, chips discretos do
 * departamento (com "sugerido pela IA") e do responsável. A conversa aberta ganha a
 * barra de acento.
 */
export function InboxItem({
  linha,
  href,
  fotoUrl,
  agoraMs,
  atual = false,
  selecionavel = false,
  selecionada = false,
  onToggleSelect,
  onReabrirAtual,
  abrirMenu,
  mostrarLinha = false,
  mostrarEstado = false,
}: {
  linha: LinhaFila;
  href: string;
  fotoUrl: string | null;
  agoraMs: number;
  /** Com >1 linha na instalação, mostra o selo da linha da conversa. */
  mostrarLinha?: boolean;
  mostrarEstado?: boolean;
  /** Conversa aberta agora. */
  atual?: boolean;
  selecionavel?: boolean;
  selecionada?: boolean;
  onToggleSelect?: () => void;
  /** Re-clique na conversa já aberta com msg nova: confirma o visto sem recarregar a fila. */
  onReabrirAtual?: () => void;
  abrirMenu: AbrirMenu;
}) {
  // Pede atenção (espera, IA ou não lidas): nome forte. O resto fica mais leve.
  const semPendencia = linha.naoLidas === 0 && !linha.esperaDesde && !linha.ia;
  const selo = linha.atendimento && selosAtendimento[linha.atendimento];
  const classeLinha = cn(
    "relative grid w-full items-center gap-x-3 gap-y-[3px] border-b border-line px-5 py-3.5 text-left text-[14px] leading-normal text-fg outline-none transition-colors max-[860px]:px-4",
    selecionavel ? "cursor-pointer grid-cols-[20px_40px_minmax(0,1fr)]" : "grid-cols-[40px_minmax(0,1fr)]",
    "focus-visible:shadow-[inset_0_0_0_2px_var(--color-accent)]",
    atual
      ? "bg-selected before:absolute before:inset-y-2.5 before:left-0 before:w-0.5 before:rounded-r-sm before:bg-accent"
      : "hover:bg-surface-2",
  );
  const conteudo = (
    <>
      {selecionavel && (
        <input
          type="checkbox"
          checked={selecionada}
          onChange={() => onToggleSelect?.()}
          aria-label={`Selecionar ${linha.nome}`}
          className="row-span-2 h-4 w-4 accent-accent"
        />
      )}
      <Avatar nome={linha.nome} tipo={linha.tipo} fotoUrl={fotoUrl} tamanho="lg" className="row-span-2" />
      <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <b title={linha.nome} className={cn("min-w-0 flex-[1_1_6ch] truncate", semPendencia ? "font-medium text-fg-dim" : "font-semibold text-fg")}>
          {linha.nome}
        </b>
        <span className="ml-auto flex items-center gap-1.5">
          {selo && <Badge variant={selo.variante} className="wf-selo">{selo.nome}</Badge>}
          {linha.ia ? (
            <EstadoDaIa ia={linha.ia} />
          ) : linha.esperaDesde ? (
            <AnelEspera ms={Math.max(0, agoraMs - Date.parse(linha.esperaDesde))} nivel={linha.slaNivel ?? null} nova={linha.temMsgNova} />
          ) : (
            <>
              {linha.silenciada && <Icone nome="mute" tamanho={13} className="text-fg-mute" aria-label="Silenciada" />}
              <span className="font-mono text-[11.5px] tabular-nums text-fg-faint">{quandoCurto(linha.ultimaEm, agoraMs)}</span>
            </>
          )}
        </span>
      </span>
      <span className="wc-preview flex min-w-0 items-center gap-2">
        <span className="flex-1 truncate text-[13px] text-fg-dim">
          {linha.previa ? (
            <>
              {linha.previa.de && (linha.tipo === "grupo" || linha.previa.de === "Você" || linha.previa.de === "IA") && (
                <span className="text-fg-faint">{linha.previa.de}: </span>
              )}
              {linha.previa.texto}
            </>
          ) : (
            <span className="text-fg-faint">sem mensagens</span>
          )}
        </span>
        {mostrarEstado ? (
          <Badge variant={linha.naoLidas ? "ok" : "neutral"} className="wf-selo">
            {linha.naoLidas === 0 ? "Lida" : linha.naoLidas === 1 ? "Não lida" : `${linha.naoLidas} não lidas`}
          </Badge>
        ) : (
          <Contador n={linha.naoLidas} destaque={linha.mencao} tom={linha.temMsgNova ? "ok" : undefined} className="shrink-0" />
        )}
      </span>
      {/* As etiquetas usam a largura inteira abaixo da prévia, sem disputar espaço com o nome e o horário. */}
      <span
        className={cn(
          "flex min-w-0 flex-wrap items-center gap-1.5 text-[11.5px] leading-none text-fg-faint empty:hidden",
          selecionavel ? "col-start-3" : "col-start-2",
        )}
      >
        {linha.mencao ? (
          <Badge variant="accent" className="h-5 shrink-0 px-1.5 text-[11.5px]">
            menção
          </Badge>
        ) : (
          linha.etiqueta && <Etiqueta nome={linha.etiqueta} tamanho="sm" className="max-w-full overflow-hidden" />
        )}
        {mostrarLinha && linha.linha && (
          <SeloLinha rotulo={linha.linhaRotulo ?? linha.linha} cor={linha.linhaCor} className="max-w-full overflow-hidden whitespace-nowrap" />
        )}
        {linha.placaPrincipal && (
          <span
            title={`Veículo do cliente: ${linha.placaPrincipal}`}
            className="inline-flex h-5 shrink-0 items-center rounded-[5px] border border-line-2 px-1.5 font-mono text-[11px] font-medium text-fg-dim"
          >
            {linha.placaPrincipal}
          </span>
        )}
        {linha.osEtapa && (
          <span
            title={linha.osAtrasada ? "Previsão do serviço vencida" : "Etapa atual do serviço"}
            className={cn(
              "inline-flex h-5 shrink-0 items-center rounded-[5px] border px-1.5 text-[11px] font-medium",
              linha.osAtrasada
                ? "border-danger/40 bg-danger-bg text-danger"
                : "border-line-2 text-fg-dim",
            )}
          >
            {ROTULO_ETAPA_OFICINA[linha.osEtapa as EtapaOficina] ?? linha.osEtapa}
          </span>
        )}
        {linha.slaNivel && linha.slaNivel !== "ok" && (
          <span
            title={`Meta de primeira resposta: ${linha.slaMetaMin ?? "?"} min de expediente — ${linha.slaPct ?? "?"}% consumido`}
            className={cn(
              "inline-flex h-5 shrink-0 items-center rounded-[5px] border px-1.5 text-[11px] font-medium",
              linha.slaNivel === "estourada"
                ? "border-danger/40 bg-danger-bg text-danger"
                : "border-warn-mark/40 bg-warn-bg text-warn",
            )}
          >
            {linha.slaNivel === "estourada" ? "SLA estourado" : `SLA ${linha.slaPct ?? "?"}%`}
          </span>
        )}
        {linha.aguardaOk !== null && linha.ia?.tipo !== "ok" && (
          <span
            title={`A triagem preparou uma pergunta para o cliente; responda "ok ${linha.aguardaOk}" no seu WhatsApp para enviar`}
            className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-[11.5px] font-medium text-id-ia"
          >
            <Icone nome="spark" tamanho={12} />
            espera seu OK
          </span>
        )}
        {linha.departamentoNome && (
          <span
            title={linha.departamentoSugerido ? "Departamento sugerido pela IA; confirme ou troque" : "Departamento da conversa"}
            className="inline-flex max-w-full items-center gap-1.5 rounded-[5px] border border-line-2 px-1.5 py-[3px] text-fg-dim"
          >
            <span className="truncate">{linha.departamentoNome}</span>
            {linha.departamentoSugerido && <span className="whitespace-nowrap text-id-ia">sugerido pela IA</span>}
          </span>
        )}
        {linha.responsavelNome && (
          <span title="Responsável pela conversa" className="inline-flex min-w-0 items-center gap-1">
            <Icone nome="user" tamanho={12} />
            <span className="truncate">{linha.responsavelNome}</span>
          </span>
        )}
      </span>
    </>
  );

  if (selecionavel) {
    return (
      <label data-slug={linha.slug} className={classeLinha}>
        {conteudo}
      </label>
    );
  }

  return (
    <div className="wc-thread" {...eventosMenu(abrirMenu, true)}>
      <Link
        href={href}
        data-slug={linha.slug}
        aria-current={atual ? "page" : undefined}
        onClick={atual && (linha.temMsgNova || linha.naoLidas > 0) ? () => onReabrirAtual?.() : undefined}
        className={classeLinha}
      >
        {conteudo}
      </Link>
      <BotaoOpcoes variante="row" slug={linha.slug} rotulo={`Opções de ${linha.nome}`} abrir={abrirMenu} />
    </div>
  );
}
