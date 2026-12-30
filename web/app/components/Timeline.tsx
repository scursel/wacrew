"use client";

import { useRouter } from "next/navigation";
import { Fragment, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AtendimentoComAutor, LeitorConversa, MensagemComCitacao } from "@/lib/autores-conversa";
import {
  type AvisoEntrega,
  autoria,
  blocosDaConversa,
  chaveDia,
  type EventoEntrega,
  ligarEntregas,
  rotuloDia,
  ultimoGroupJid,
} from "@/lib/caixa";
import type { MessageView } from "@/lib/data";
import { fundirMensagens, mesclarCaudaMensagens } from "@/lib/dm-irmaos";
import { type EventoAuditoriaView, filtrarEventos, textoEventoAuditoria } from "@/lib/eventos-atribuicao";
import type { PresencaAgente } from "@/lib/equipe/presenca-interna";
import { instanteLongo } from "@/lib/formatar-data";
import { comportamentoDeRolagem } from "@/lib/movimento";
import type { NotaInterna } from "@/lib/notas-internas";
import { frasePresencaEquipe } from "@/lib/presenca-equipe";
import type { ResultadoBuscaMensagem } from "@/lib/busca-mensagens";
import { casaBusca } from "@/lib/busca";
import { contactsFromMessages } from "@/lib/chat-contacts";
import { registrarVisto, useCaixaConfirmacao } from "./caixa/contexto-caixa";
import { lerJsonCompartilhado } from "./caixa/leitura-compartilhada";
import { SeloLinha } from "./caixa/SeloLinha";
import { type AbrirMenu, DialogoCaixa, eventosMenu } from "./ui/MenuContexto";
import { Bubble } from "./chat/Bubble";
import { Composer, type MembroEquipeInterna, type ParticipanteGrupo, type ReplyTarget } from "./chat/Composer";
import { atendimentoParaLeitor, baseName, numberFromJid } from "./chat/format";
import { enviarArquivo } from "./chat/enviar-arquivo";
import { erroDeEnvio, type FalhaEnvio, gravarFalhas, identidadeConta, incluirFalha, lerFalhas } from "./chat/falhas-envio";
import { liberarSugestao, SuggestionCard } from "./chat/SuggestionCard";
import { PresenceLine } from "./PresenceLine";
import { checarSessao, useRotas } from "./RotasPainel";
import { useTempoReal } from "./TempoRealProvider";
import { Avatar, Button, CampoBusca, IconButton, Segmentado, cn, Icone } from "./ui";

function SeparadorDia({ iso, agora }: { iso: string; agora: number }) {
  return (
    <div className="mb-1 mt-6 flex items-center gap-3 font-mono text-[11px] font-medium leading-none text-fg-faint before:h-px before:flex-1 before:bg-line after:h-px after:flex-1 after:bg-line">
      {rotuloDia(iso, agora)}
    </div>
  );
}

/** Aviso da fila de envio (entrega interrompida ou cancelada), como linha de sistema. */
function AvisoLine({ aviso }: { aviso: AvisoEntrega }) {
  return (
    <div
      className="mt-4 inline-flex max-w-full items-center gap-2 self-center rounded-full border border-line bg-surface px-3 py-1.5 text-center text-[12.5px] text-fg-dim"
      title={instanteLongo(aviso.ts)}
    >
      <Icone nome="alert" tamanho={14} className="shrink-0 text-warn" />
      {aviso.texto}
    </div>
  );
}

function EventoAuditoriaLine({ evento }: { evento: EventoAuditoriaView }) {
  const daIA = evento.tipo === "sugestao";
  return (
    <div
      className={cn(
        "mt-3 inline-flex max-w-full items-center gap-1.5 self-center rounded-full bg-surface-2 px-3 py-1 text-center text-[11.5px]",
        daIA ? "text-id-ia" : "text-fg-faint",
      )}
      title={instanteLongo(evento.ts)}
    >
      <Icone nome={daIA ? "spark" : "history"} tamanho={12} className="shrink-0" />
      <span>{textoEventoAuditoria(evento)}</span>
      <span className="font-mono text-[10.5px] opacity-80">{evento.ts.slice(11, 16)}</span>
    </div>
  );
}

function NotaLine({ nota }: { nota: NotaInterna }) {
  const partes = nota.texto.split(/(@[a-z0-9._-]{2,32})/gi);
  return (
    <div
      className="mt-4 flex max-w-[82%] flex-col self-end rounded-[12px] border border-warn/40 bg-warn-bg px-3.5 py-2.5 text-[13.5px] text-fg [box-shadow:var(--shadow-xs)]"
      title={instanteLongo(nota.timestamp)}
    >
      <div className="mb-1 flex items-center gap-1.5 text-[11.5px] font-semibold text-warn">
        <Icone nome="lock" tamanho={12} />
        <span>Nota privada</span>
        <span className="text-fg-dim">· {nota.autorNome}</span>
        <span className="ml-auto font-mono font-normal text-fg-faint">{nota.timestamp.slice(11, 16)}</span>
      </div>
      <p className="whitespace-pre-wrap break-words leading-[1.45]">
        {partes.map((p, i) =>
          p.startsWith("@") && p.length > 2 ? (
            <strong key={`${i}-${p}`} className="rounded bg-warn/15 px-1 font-semibold text-warn">
              {p}
            </strong>
          ) : (
            <Fragment key={`${i}-${p}`}>{p}</Fragment>
          ),
        )}
      </p>
    </div>
  );
}

/** Chamada vira uma linha de sistema no meio da conversa, não um balão. */
function CallLine({ m }: { m: MessageView }) {
  const call = m.call;
  if (!call) return null;
  const kind = call.isVideo ? "Chamada de vídeo" : "Chamada de voz";
  const outcomeLabel: Record<string, string> = {
    missed: "perdida",
    accepted: "atendida",
    rejected: "recusada",
    ongoing: "em andamento",
  };
  const outcome = outcomeLabel[call.outcome] ?? call.outcome;
  const missed = call.outcome === "missed";
  const who = m.senderName && m.senderName !== "desconhecido" ? ` de ${m.senderName}` : "";
  return (
    <div
      className="mt-4 inline-flex items-center gap-2 self-center rounded-full border border-line bg-surface px-3 py-1.5 text-center text-[12.5px] text-fg-dim"
      title={instanteLongo(m.timestamp)}
    >
      <Icone nome={call.isVideo ? "video" : "call"} tamanho={14} className={missed ? "text-danger" : "text-fg-faint"} />
      {kind}
      {who} {outcome}
    </div>
  );
}

// Tempo que a MINHA última mensagem precisa ficar sem resposta para sugerir acompanhamento.
// (Espelha COPILOT_FOLLOWUP_AFTER_MIN do servidor; a rota revalida.)
const FOLLOWUP_AFTER_MS = 60 * 60_000;

// Voltar à conversa durante o pedido não libera um segundo clique.
const reenviosEmCurso = new Map<string, string>();

const ROTULO_TIPO: Record<string, string> = {
  audio: "Áudio",
  image: "Imagem",
  video: "Vídeo",
  gif: "GIF",
  document: "Documento",
  sticker: "Figurinha",
};

function ObservacaoAtendimento({ atendimento }: { atendimento: AtendimentoComAutor }) {
  return (
    <aside
      aria-label="Último atendimento"
      className="my-2 rounded-lg border border-accent-line bg-accent-soft px-3 py-2 text-[12px] leading-relaxed text-fg"
    >
      <p className="font-semibold">Conversa reaberta pelo cliente</p>
      <p className="break-words text-fg-dim">
        Último atendimento por <strong className="font-medium text-fg">{atendimento.atendente || "responsável não identificado"}</strong>
        {" · Resolvido em "}
        <time dateTime={atendimento.resolvidoEm}>{instanteLongo(atendimento.resolvidoEm)}</time>
      </p>
    </aside>
  );
}

export interface CabecalhoConversa {
  avatarPath: string | null;
  tipo: "grupo" | "dm";
  /** Quantas pessoas (fora a própria conta) escreveram na conversa. */
  pessoas: number;
  abrirMenu: AbrirMenu;
  /** Ações à direita: modo de envio, menu e painel. */
  acoes?: ReactNode;
}

export function Timeline({
  slug,
  chaveLocal,
  groupName,
  messages: initial,
  ultimoAtendimentoInicial = null,
  total,
  agoraInicial,
  leitor,
  aguardando,
  loginAtendente,
  jidReserva = null,
  cabecalho,
  draft,
  onPedirResumo,
  lastSeenInicial = null,
  copilotoInicial,
  aoChegarMensagem,
  participantes,
  atendenteNome = null,
  departamentoNome = null,
  variaveisResposta,
  acoesComposer,
  linhaInfo,
  gestao,
}: {
  slug: string;
  chaveLocal: string;
  groupName: string;
  messages: MessageView[];
  ultimoAtendimentoInicial?: AtendimentoComAutor | null;
  /** Total real do chat (a lista inicial é só a janela final, paginada). */
  total?: number;
  /** Relógio do servidor, para "hoje"/"ontem" saírem iguais no servidor e no navegador. */
  agoraInicial: number;
  leitor: LeitorConversa;
  aguardando: boolean;
  loginAtendente: string | null;
  /** JID do grupo quando a conversa ainda não tem mensagem (captura recém-ligada). */
  jidReserva?: string | null;
  cabecalho: CabecalhoConversa;
  /** Rascunho do copiloto do painel para o compositor. */
  draft?: { text: string; nonce: number } | null;
  /** Dispara a geração de um novo resumo no painel lateral (menu de IA do compositor). */
  onPedirResumo?: () => void;
  lastSeenInicial?: string | null;
  /** Copiloto já lido no servidor (painel do dono): dispensa o GET /api/triage da abertura. */
  copilotoInicial?: boolean;
  /** Mensagem nova que entrou pelo poll (o workspace reabre conversa resolvida, risco 1). */
  aoChegarMensagem?: (m: MessageView) => void;
  participantes?: ParticipanteGrupo[];
  atendenteNome?: string | null;
  departamentoNome?: string | null;
  /** Variáveis do veículo (respostas prontas {{veiculo}} etc.), quando há ficha. */
  variaveisResposta?: { veiculo?: string; placa?: string; medida_pneu?: string; proxima_revisao?: string };
  /** Ações rápidas (Assumir atendimento / Resolver) exibidas junto à caixa de mensagem. */
  acoesComposer?: ReactNode;
  /** Linha da conversa quando a instalação tem >1 (selo no cabeçalho + composer travado). */
  linhaInfo?: { id: string; rotulo: string; cor?: string | null; ultimos4?: string } | null;
  /** Gestão da conversa (responsável/departamento): logo abaixo do cabeçalho, nunca acima da identidade. */
  gestao?: ReactNode;
}) {
  const { donoLogin } = leitor;
  const [registros, setMessages] = useState<MensagemComCitacao[]>(initial);
  // Apresenta também as citações e respostas com o nome atual da DM.
  const messages = useMemo(() => cabecalho.tipo === "dm"
    ? registros.map((m) => m.fromMe || m.senderName === groupName ? m : { ...m, senderName: groupName })
    : registros, [registros, cabecalho.tipo, groupName]);
  const [atendimento, setUltimoAtendimento] = useState(ultimoAtendimentoInicial);
  const ultimoAtendimento = atendimentoParaLeitor(atendimento, leitor);
  useEffect(() => setUltimoAtendimento(ultimoAtendimentoInicial), [ultimoAtendimentoInicial]);
  const [totalCount, setTotalCount] = useState(total ?? initial.length);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [buscandoHistorico, setBuscandoHistorico] = useState(false);
  const [avisoHistorico, setAvisoHistorico] = useState<string | null>(null);
  // Há mais histórico acima? (some quando uma paginação volta vazia ou incompleta)
  const [hasMore, setHasMore] = useState((total ?? initial.length) > initial.length);
  const [teamIds, setTeamIds] = useState<Set<string>>(new Set());
  const [copilotOn, setCopilotOn] = useState(copilotoInicial ?? false);
  const caixaCtx = useCaixaConfirmacao();
  const [showJump, setShowJump] = useState(false);
  const [mediaFilter, setMediaFilter] = useState("all");
  const [filtroAberto, setFiltroAberto] = useState(false);
  // Pedido explícito de rascunho ("Responder com IA" no menu do compositor): funciona mesmo com copiloto desligado.
  const [pedidoRascunho, setPedidoRascunho] = useState<{ id: string; n: number; manual: boolean } | null>(null);
  const [replyTo, setReplyTo] = useState<ReplyTarget | null>(null);
  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  const [forwardMsg, setForwardMsg] = useState<MessageView | null>(null);
  const [droppedFiles, setDroppedFiles] = useState<{ files: File[]; nonce: number } | null>(null);
  const chave = `wac-falhas:${chaveLocal}`;
  const [failedMsgs, setFailedMsgs] = useState<FalhaEnvio[]>([]);
  const [falhasSalvas, setFalhasSalvas] = useState(true);
  const [reenviando, setReenviando] = useState<string | null>(null);
  const falhasRef = useRef<FalhaEnvio[] | null>(null);
  useEffect(() => {
    function restaurar() {
      const atuais = falhasRef.current;
      falhasRef.current = lerFalhas(chave).map((f) => ({ ...f, // Outra aba pode ter escolhido outro arquivo: nunca juntar o nome de um com os bytes do outro.
        file: atuais?.find((a) => a.id === f.id && a.arquivo === f.arquivo)?.file }));
      setReenviando(reenviosEmCurso.get(chave) ?? null);
      setFailedMsgs(falhasRef.current);
    }
    function emOutraAba(e: StorageEvent) {
      if (e.key === chave) restaurar();
    }
    restaurar();
    window.addEventListener(chave, restaurar);
    window.addEventListener("storage", emOutraAba);
    return () => {
      falhasRef.current = null;
      window.removeEventListener(chave, restaurar);
      window.removeEventListener("storage", emOutraAba);
    };
  }, [chave]);

  // O envio pode terminar depois de sair da conversa. Grava aqui, mesmo se a tela já desmontou.
  // Devolve se a gravação persistiu: com a cota cheia, o compositor mantém o texto.
  const atualizarFalhas = useCallback((alterar: (lista: FalhaEnvio[]) => FalhaEnvio[]): boolean => {
    const lista = alterar(falhasRef.current ?? lerFalhas(chave));
    const salvas = gravarFalhas(chave, lista);
    if (falhasRef.current) {
      falhasRef.current = lista;
      setFalhasSalvas(salvas);
      setFailedMsgs(lista);
    } else {
      window.dispatchEvent(new Event(chave));
    }
    return salvas;
  }, [chave]);
  const [unreadCutoff] = useState<string | null>(lastSeenInicial);
  const [buscaAberta, setBuscaAberta] = useState(false);
  const [buscaTexto, setBuscaTexto] = useState("");
  const [buscaResultados, setBuscaResultados] = useState<ResultadoBuscaMensagem[]>([]);
  const [buscaCarregando, setBuscaCarregando] = useState(false);
  const [notasInternas, setNotasInternas] = useState<NotaInterna[]>([]);
  const [eventosAuditoria, setEventosAuditoria] = useState<EventoAuditoriaView[]>([]);
  const [equipeInterna, setEquipeInterna] = useState<MembroEquipeInterna[]>([]);
  const [outrosAgentes, setOutrosAgentes] = useState<PresencaAgente[]>([]);
  const [isTypingLocal, setIsTypingLocal] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const router = useRouter();
  const rotas = useRotas();
  const tempoReal = useTempoReal();

  // Na área de atendimento a rota confere esta identidade contra a sessão: uma aba
  // velha, de outra conta, não envia como a conta nova (a troca recarrega a aba —
  // ver GroupWorkspace; isto é a rede de segurança no servidor).
  const contaEsperada = useMemo(
    () => (rotas.modo === "atendimento" ? identidadeConta(leitor.eu, leitor.donoLogin, leitor.versao) : undefined),
    [rotas.modo, leitor.eu, leitor.donoLogin, leitor.versao],
  );

  const filterOptions = useMemo(() => {
    const order = ["audio", "image", "video", "gif", "document", "sticker"] as const;
    const present = new Set(messages.map((m) => m.type));
    return [{ valor: "all", rotulo: "Tudo" }, ...order.filter((t) => present.has(t)).map((t) => ({ valor: t, rotulo: ROTULO_TIPO[t] ?? t }))];
  }, [messages]);

  const shown = useMemo(
    () => (mediaFilter === "all" ? messages : messages.filter((m) => m.type === mediaFilter)),
    [messages, mediaFilter],
  );

  // Preso ao fim: enquanto a pessoa não sobe, o que cresce (imagem, áudio, mensagem nova) mantém o fim à vista.
  // Só um gesto da pessoa (roda, toque, tecla) solta o fim; a rolagem que o próprio
  // conteúdo provoca ao crescer não conta.
  const presoNoFim = useRef(true);
  const ultimoGesto = useRef(0);
  const conteudoRef = useRef<HTMLDivElement>(null);
  const marcarGesto = useCallback(() => {
    ultimoGesto.current = Date.now();
  }, []);

  // Estado atual das mensagens para os timers do histórico (eles chamam loadOlder fora do clique).
  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  const olderEmCurso = useRef(false);
  const timersHistorico = useRef<number[]>([]);
  useEffect(() => {
    const timers = timersHistorico.current;
    return () => {
      for (const t of timers) window.clearTimeout(t);
      timers.length = 0;
    };
  }, []);

  // Pagina o histórico para cima (como no WhatsApp), preservando a posição.
  const loadOlder = useCallback(async () => {
    const first = messagesRef.current.find((m) => m.type !== "call");
    if (!first || olderEmCurso.current) return;
    olderEmCurso.current = true;
    setLoadingOlder(true);
    try {
      const res = checarSessao(
        await fetch(rotas.mensagens(slug, { before: first.id, limit: 150 }), { cache: "no-store" }),
        rotas,
      );
      if (!res.ok) return;
      const older = (await res.json()) as MessageView[];
      const n = older.filter((m) => m.type !== "call").length;
      if (n === 0) {
        setHasMore(false);
        return;
      }
      const el = scrollRef.current;
      const prevHeight = el?.scrollHeight ?? 0;
      setMessages((cur) => fundirMensagens([older, cur]));
      // Página cheia = ainda pode haver mais no disco (ex.: bloco que o WhatsApp acabou de devolver).
      setHasMore(n >= 150);
      // Reancora a rolagem depois que o bloco novo pintar acima.
      requestAnimationFrame(() => {
        if (el) el.scrollTop += el.scrollHeight - prevHeight;
      });
    } catch {
      /* rede ou reinício: tenta de novo no próximo clique */
    } finally {
      olderEmCurso.current = false;
      setLoadingOlder(false);
    }
  }, [slug, rotas]);

  const buscarMaisAntigasWhatsApp = useCallback(async () => {
    const first = messagesRef.current.find((m) => m.type !== "call");
    if (!first || buscandoHistorico || rotas.modo !== "dono") return;
    setBuscandoHistorico(true);
    setAvisoHistorico(null);
    try {
      const res = await fetch("/api/history", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          slug,
          jid: first.groupJid || ultimoGroupJid(messagesRef.current) || undefined,
          anchor: {
            id: first.id,
            timestampMs: Date.parse(first.timestamp),
            fromMe: Boolean(first.fromMe),
            sender: first.sender,
          },
        }),
      });
      const data = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
      if (!res.ok || !data?.ok) {
        setAvisoHistorico(res.status === 502 ? "O WhatsApp está desconectado." : data?.error || "Não deu pra pedir o histórico agora.");
        return;
      }
      setAvisoHistorico(
        "Pedido enviado ao WhatsApp — se houver mais histórico no celular, aparece em instantes",
      );
      // O celular devolve o bloco com atraso; tenta puxar sem perder a rolagem.
      timersHistorico.current.push(
        window.setTimeout(() => void loadOlder(), 3000),
        window.setTimeout(() => void loadOlder(), 8000),
      );
    } catch {
      setAvisoHistorico("Não deu pra pedir o histórico agora.");
    } finally {
      setBuscandoHistorico(false);
    }
  }, [buscandoHistorico, rotas.modo, slug, loadOlder]);

  const onScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const distancia = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (distancia < 200) presoNoFim.current = true;
    else if (Date.now() - ultimoGesto.current < 1500) presoNoFim.current = false;
    setShowJump(distancia > 400);
    if (el.scrollTop < 120 && hasMore && !loadingOlder && mediaFilter === "all") {
      void loadOlder();
    }
  }, [hasMore, loadingOlder, mediaFilter, loadOlder]);

  const jumpToBottom = useCallback(() => {
    presoNoFim.current = true;
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: comportamentoDeRolagem() });
  }, []);

  // Ids do carregamento inicial: só anima a entrada do que chegar depois.
  const initialIds = useRef(new Set(initial.map((m) => m.id)));

  // Quem é do time (para marcar e separar de cliente).
  useEffect(() => {
    if (!rotas.recursos.time) return;
    let alive = true;
    lerJsonCompartilhado<Array<{ id: string; ids?: string[]; role: string }>>("/api/team")
      .then((cs) => {
        if (alive && cs) setTeamIds(new Set(cs.filter((c) => c.role === "team").flatMap((c) => c.ids ?? [c.id])));
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [rotas]);

  // Copiloto ligado neste chat: sem ele, nenhum rascunho é pedido. O inicial já veio do servidor
  // no painel; este efeito só escuta a mudança feita no painel (aí relê, compartilhado).
  useEffect(() => {
    let alive = true;
    if (!rotas.recursos.copiloto) return;
    if (copilotoInicial !== undefined) setCopilotOn(copilotoInicial);
    const ler = () =>
      lerJsonCompartilhado<{ copilot?: Record<string, boolean> }>("/api/triage", { ttlMs: 0, forcar: true })
        .then((t) => {
          if (alive && t) setCopilotOn(Boolean(t.copilot?.[slug]));
        })
        .catch(() => {});
    if (copilotoInicial === undefined) void ler();
    // O painel do cliente liga e desliga o copiloto: acompanha sem recarregar.
    window.addEventListener("copiloto:mudou", ler);
    return () => {
      alive = false;
      window.removeEventListener("copiloto:mudou", ler);
    };
    // copilotoInicial só na montagem/troca de slug: o valor vivo vem do evento acima.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug, rotas]);

  // Marca a conversa como vista ao abrir: confirmando com o instante do servidor, o overlay
  // zera as não lidas na fila na hora — sem refresh global (que trazia a fila inteira de volta).
  // Falha/sessão expirada não confirma nada: fica o último estado, sem sucesso falso.
  useEffect(() => {
    if (aguardando) return;
    let vivo = true;
    registrarVisto(slug, rotas)
      .then((confs) => {
        if (vivo) caixaCtx?.confirmarVarias(confs);
      })
      .catch(() => {});
    return () => {
      vivo = false;
    };
    // caixaCtx é contexto estável da Caixa; a chave da confirmação é o slug capturado.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug, rotas, aguardando]);

  const contacts = useMemo(() => {
    const mapa = contactsFromMessages(messages, teamIds);
    // Uma menção ao número da loja não identifica uma pessoa da equipe.
    if (leitor.eu !== "@dono") {
      for (const id of mapa.mine) mapa.names.set(id, "Loja");
      mapa.mine.clear();
    }
    return mapa;
  }, [messages, teamIds, leitor.eu]);

  // Entregas da IA nesta conversa (só no painel do dono): numeram os balões e avisam o que não saiu.
  const [eventos, setEventos] = useState<EventoEntrega[]>([]);
  const primeiraTs = messages[0]?.timestamp ?? "";
  useEffect(() => {
    if (rotas.modo !== "dono") return;
    let vivo = true;
    // Uma hora antes da primeira mensagem carregada: pega a entrega que começou um pouco antes.
    const desde = primeiraTs ? new Date(Date.parse(primeiraTs) - 3_600_000).toISOString() : "";
    const ler = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const res = await fetch(`/api/entregas/historico?slug=${encodeURIComponent(slug)}&desde=${encodeURIComponent(desde)}`, { cache: "no-store" });
        if (!res.ok) return;
        const d = (await res.json()) as { eventos?: EventoEntrega[] };
        if (vivo) setEventos(d.eventos ?? []);
      } catch {
        /* painel reiniciando: fica o que já havia */
      }
    };
    void ler();
    const id = setInterval(ler, 10_000);
    return () => {
      vivo = false;
      clearInterval(id);
    };
  }, [slug, rotas, primeiraTs]);

  // Relógio da tela: começa no do servidor (sem diferença na hidratação) e anda a cada minuto,
  // para "hoje"/"ontem" virarem e o acompanhamento amadurecer sem recarregar.
  const [agora, setAgora] = useState(agoraInicial);
  useEffect(() => {
    setAgora(Date.now());
    const t = setInterval(() => setAgora(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);

  // Alvo do rascunho:
  //  - pedido explícito ("Responder com IA") funciona sempre, mesmo com copiloto desligado;
  //  - automático (com copiloto ligado): última recebida ou última minha parada há >= FOLLOWUP_AFTER_MS.
  const suggest = useMemo<{ id: string; followup: boolean; manual: boolean } | null>(() => {
    const last = [...messages].reverse().find((m) => m.type !== "call");
    if (!last) return null;
    // O pedido manual vale só para a mensagem em que foi feito. Chegou outra: perde o efeito e o copiloto volta a agir.
    if (pedidoRascunho?.manual && pedidoRascunho.id === last.id) return { id: last.id, followup: Boolean(last.fromMe), manual: true };
    if (!copilotOn) return null;
    if (!last.fromMe) return { id: last.id, followup: false, manual: false };
    const ageMs = agora - new Date(last.timestamp).getTime();
    if (ageMs < FOLLOWUP_AFTER_MS) return null;
    return { id: last.id, followup: true, manual: false };
  }, [messages, copilotOn, agora, pedidoRascunho]);

  const pedirRascunho = useCallback(() => {
    const last = [...messages].reverse().find((m) => m.type !== "call");
    if (!last) return;
    liberarSugestao(last.id);
    setPedidoRascunho((p) => ({ id: last.id, n: (p?.n ?? 0) + 1, manual: true }));
  }, [messages]);

  // Busca mensagens novas a cada 3 s (a tela atualiza sozinha). Só mexe no estado
  // quando a resposta muda de verdade: compara o corpo cru antes de parsear.
  const lastBodyRef = useRef<string>("");
  // Um poll novo cancela o anterior ainda em voo: a resposta atrasada não sobrescreve a mais nova.
  const pollRef = useRef<AbortController | null>(null);
  // Um poll por vez: o tique do intervalo não empilha atrás de um pedido lento (senão nunca atualiza).
  // Um aviso (envio, evento do SSE) cancela o que está em voo, porque o que chega depois é mais novo.
  const poll = useCallback(async (urgente = false) => {
    if (pollRef.current && !urgente) return;
    pollRef.current?.abort();
    const ctrl = new AbortController();
    pollRef.current = ctrl;
    try {
      const res = checarSessao(
        await fetch(rotas.mensagens(slug, { incluirUltimoAtendimento: true }), {
          cache: "no-store",
          signal: AbortSignal.any([ctrl.signal, AbortSignal.timeout(10_000)]),
        }),
        rotas,
      );
      if (!res.ok) return;
      const body = await res.text();
      if (ctrl.signal.aborted || body === lastBodyRef.current) return;
      const { messages: tail, ultimoAtendimento: atendimento } = JSON.parse(body) as {
        messages: MessageView[];
        ultimoAtendimento: AtendimentoComAutor | null;
      };
      if (!Array.isArray(tail)) return;
      lastBodyRef.current = body;
      // Aviso ao workspace das mensagens que entraram agora (reabrir conversa resolvida).
      if (aoChegarMensagem) {
        const atuais = new Set(messagesRef.current.map((m) => m.id));
        for (const m of tail) if (!atuais.has(m.id)) aoChegarMensagem(m);
      }
      setUltimoAtendimento(atendimento);
      // Preserva o histórico paginado acima e troca só a cauda (o que veio agora, por id).
      // Cauda vazia não zera a tela (fusão transitória / reinício).
      setMessages((cur) => mesclarCaudaMensagens(cur, tail));
    } catch {
      /* coletor ou painel reiniciando, ou poll substituído por outro */
    } finally {
      if (pollRef.current === ctrl) pollRef.current = null;
    }
  }, [slug, rotas, aoChegarMensagem]);

  // Total da conversa só cresce com a cauda (antes era atualizado dentro do updater de setMessages).
  useEffect(() => {
    setTotalCount((t) => Math.max(t, messages.length));
  }, [messages.length]);

  useEffect(() => () => pollRef.current?.abort(), []);

  // Responder assume a conversa no servidor: além das mensagens, refaz a página para o cabeçalho
  // (responsável e departamento) mostrar o estado novo.
  const aoEnviar = useCallback(() => {
    void poll(true);
    router.refresh();
  }, [poll, router]);

  useEffect(() => {
    const intervalo = tempoReal?.ativo ? 30_000 : 3000;
    // Aba escondida não busca: ao voltar, o próximo tique já atualiza.
    const id = setInterval(() => {
      if (document.visibilityState === "visible") void poll();
    }, intervalo);
    return () => clearInterval(id);
  }, [poll, tempoReal?.ativo]);

  const slugColabRef = useRef(slug);
  slugColabRef.current = slug;
  const carregarColaboracao = useCallback(async () => {
    const pedido = slug;
    try {
      // Compartilhado com o CardPassagem (mesma URL da atribuição): uma requisição só por montagem.
      const [d, aud] = await Promise.all([
        lerJsonCompartilhado<{ notas?: NotaInterna[]; equipe?: MembroEquipeInterna[] }>(
          `/api/atendimento/notas-internas?slug=${encodeURIComponent(pedido)}`,
          { ttlMs: 0, forcar: true },
        ),
        lerJsonCompartilhado<{ eventos?: EventoAuditoriaView[] }>(
          `/api/atendimento/atribuicao?slug=${encodeURIComponent(pedido)}`,
          { ttlMs: 0, forcar: true },
        ),
      ]);
      if (slugColabRef.current !== pedido) return; // resposta da conversa anterior não pinta na nova
      if (d) {
        if (Array.isArray(d.notas)) setNotasInternas(d.notas);
        if (Array.isArray(d.equipe)) setEquipeInterna(d.equipe);
      }
      if (aud && Array.isArray(aud.eventos)) setEventosAuditoria(aud.eventos);
    } catch {
      /* ignora erro transitório */
    }
  }, [slug]);

  useEffect(() => {
    void carregarColaboracao();
    const id = setInterval(() => {
      if (document.visibilityState === "visible") void carregarColaboracao();
    }, 20_000);
    return () => clearInterval(id);
  }, [carregarColaboracao]);

  useEffect(() => {
    let alive = true;
    const enviarPresenca = (estado: "vendo" | "digitando") => {
      fetch("/api/atendimento/presenca-interna", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ slug, estado }),
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((d: { outros?: PresencaAgente[] } | null) => {
          if (alive && Array.isArray(d?.outros)) setOutrosAgentes(d.outros);
        })
        .catch(() => {});
    };
    enviarPresenca(isTypingLocal ? "digitando" : "vendo");
    const id = setInterval(() => {
      if (document.visibilityState === "visible") enviarPresenca(isTypingLocal ? "digitando" : "vendo");
    }, 6000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [slug, isTypingLocal]);

  useEffect(() => {
    return () => {
      fetch("/api/atendimento/presenca-interna", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ slug, estado: "saindo" }),
        keepalive: true,
      }).catch(() => {});
    };
  }, [slug]);

  useEffect(() => {
    if (!tempoReal) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const unsub = tempoReal.assinar((ev) => {
      if (ev.slug !== slug) return;
      if (
        ev.tipo === "message" ||
        ev.tipo === "reaction" ||
        ev.tipo === "receipt" ||
        ev.tipo === "edit" ||
        ev.tipo === "delete" ||
        ev.tipo === "media"
      ) {
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => void poll(true), 120);
      } else if (ev.tipo === "atribuicao") {
        void carregarColaboracao();
      }
    });
    return () => {
      if (timer) clearTimeout(timer);
      unsub();
    };
  }, [tempoReal, slug, poll, carregarColaboracao]);

  // Atalho ⌘F / Ctrl+F para busca na conversa.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "f") {
        e.preventDefault();
        setBuscaAberta(true);
      } else if (e.key === "Escape" && buscaAberta) {
        setBuscaAberta(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [buscaAberta]);

  useEffect(() => {
    const q = buscaTexto.trim();
    if (!buscaAberta || q.length < 2) {
      setBuscaResultados([]);
      return;
    }
    const ac = new AbortController();
    setBuscaCarregando(true);
    const t = setTimeout(() => {
      fetch(rotas.busca(q, slug), { signal: ac.signal })
        .then((r) => (r.ok ? r.json() : null))
        .then((d: { resultados?: ResultadoBuscaMensagem[] } | null) => {
          setBuscaResultados(d?.resultados ?? []);
        })
        .catch(() => {})
        .finally(() => setBuscaCarregando(false));
    }, 200);
    return () => {
      clearTimeout(t);
      ac.abort();
    };
  }, [buscaAberta, buscaTexto, rotas, slug]);

  // Ao abrir ou trocar de conversa, vai direto para o fim e acompanha o que crescer depois.
  // biome-ignore lint/correctness/useExhaustiveDependencies: rola ao abrir/trocar
  useEffect(() => {
    const el = scrollRef.current;
    const conteudo = conteudoRef.current;
    if (!el || !conteudo) return;
    presoNoFim.current = true;
    el.scrollTop = el.scrollHeight;
    // Observa o conteúdo (imagem que carrega, mensagem nova) e a própria janela
    // (o compositor cresce com o rascunho da IA e encolhe a área da conversa).
    const obs = new ResizeObserver(() => {
      if (presoNoFim.current) el.scrollTop = el.scrollHeight;
    });
    obs.observe(conteudo);
    obs.observe(el);
    return () => obs.disconnect();
  }, [slug]);

  const nomeDe = useCallback(
    (numero: string) => (cabecalho.tipo === "dm" ? groupName : (contacts.names.get(numero) ?? null)),
    [cabecalho.tipo, groupName, contacts],
  );

  const entregas = useMemo(() => ligarEntregas(messages, eventos, agora), [messages, eventos, agora]);
  const autores = useMemo(
    () => new Map(messages.map((m) => [m.id, autoria(m, donoLogin, Boolean(entregas.baloes[m.id]), leitor)])),
    [messages, donoLogin, entregas.baloes, leitor],
  );

  const eventosVisiveis = useMemo(() => filtrarEventos(eventosAuditoria), [eventosAuditoria]);
  const frasePresenca = useMemo(() => frasePresencaEquipe(outrosAgentes), [outrosAgentes]);

  // Mensagens, avisos da fila, notas privadas e histórico de atribuição em ordem cronológica.
  const itens = useMemo(() => {
    type Item =
      | { tipo: "msg"; m: MensagemComCitacao }
      | { tipo: "aviso"; a: AvisoEntrega }
      | { tipo: "nota"; n: NotaInterna }
      | { tipo: "evento"; e: EventoAuditoriaView };
    const lista: Item[] = shown.map((m) => ({ tipo: "msg", m }));
    if (mediaFilter !== "all") return lista;
    // Com o histórico todo carregado (sem hasMore), notas e eventos anteriores à 1ª mensagem também aparecem.
    const inicio = hasMore ? (shown[0]?.timestamp ?? "") : "";
    for (const a of entregas.avisos) {
      if (!inicio || a.ts >= inicio) lista.push({ tipo: "aviso", a });
    }
    for (const n of notasInternas) {
      if (!inicio || n.timestamp >= inicio) lista.push({ tipo: "nota", n });
    }
    for (const e of eventosVisiveis) {
      if (e.tipo === "responder") continue;
      if (!inicio || e.ts >= inicio) lista.push({ tipo: "evento", e });
    }
    const ts = (i: Item) =>
      i.tipo === "msg" ? i.m.timestamp : i.tipo === "aviso" ? i.a.ts : i.tipo === "nota" ? i.n.timestamp : i.e.ts;
    return lista.sort((x, y) => (Date.parse(ts(x)) || 0) - (Date.parse(ts(y)) || 0));
  }, [shown, entregas.avisos, notasInternas, eventosVisiveis, mediaFilter, hasMore]);

  // Quem continua o bloco da mensagem anterior e o rótulo de cada bloco da IA.
  const blocos = useMemo(() => {
    const simples = itens.map((it) => (it.tipo === "msg" ? it : { tipo: "aviso" as const }));
    return blocosDaConversa(simples, entregas.baloes, donoLogin);
  }, [itens, entregas.baloes, donoLogin]);

  const contagem = new Intl.NumberFormat("pt-BR").format(totalCount);
  const filtroAtivo = mediaFilter !== "all";
  const groupJidAtual = ultimoGroupJid(messages) ?? jidReserva;

  const unreadInfo = useMemo(() => {
    if (!unreadCutoff || mediaFilter !== "all") return null;
    const incoming = shown.filter((m) => m.type !== "call" && !m.fromMe && m.timestamp > unreadCutoff);
    if (incoming.length === 0) return null;
    return { firstId: incoming[0]!.id, count: incoming.length };
  }, [shown, unreadCutoff, mediaFilter]);

  const jumpToMessage = useCallback(
    async (id: string) => {
      const rolar = () => {
        const container = scrollRef.current;
        if (!container) return false;
        const target = container.querySelector<HTMLElement>(`[data-msg-id="${CSS.escape(id)}"]`);
        if (!target) return false;
        presoNoFim.current = false;
        target.scrollIntoView({ behavior: comportamentoDeRolagem(), block: "center" });
        setHighlightedId(id);
        setTimeout(() => setHighlightedId((cur) => (cur === id ? null : cur)), 2000);
        return true;
      };
      if (rolar()) return;

      // Carrega janelas anteriores até encontrar a mensagem (limite de 10 páginas).
      let lista = messagesRef.current;
      for (let i = 0; i < 10; i++) {
        const first = lista.find((m) => m.type !== "call");
        if (!first) break;
        try {
          const res = checarSessao(
            await fetch(rotas.mensagens(slug, { before: first.id, limit: 150 }), { cache: "no-store" }),
            rotas,
          );
          if (!res.ok) break;
          const older = (await res.json()) as MessageView[];
          if (older.length === 0) {
            setHasMore(false);
            break;
          }
          lista = fundirMensagens([older, lista]);
          setMessages(lista);
          if (older.filter((m) => m.type !== "call").length < 150) setHasMore(false);
          if (lista.some((m) => m.id === id)) {
            requestAnimationFrame(() => requestAnimationFrame(() => rolar()));
            return;
          }
        } catch {
          break;
        }
      }
    },
    [rotas, slug],
  );

  // Salto automático quando a página abre com ?msg=<id> (ex.: vindo da paleta ⌘K).
  useEffect(() => {
    if (typeof window === "undefined") return;
    const msgId = new URLSearchParams(window.location.search).get("msg");
    if (msgId) void jumpToMessage(msgId);
  }, [jumpToMessage]);

  const handleEdited = useCallback((id: string, novoTexto: string) => {
    setMessages((cur) => cur.map((m) => (m.id === id ? { ...m, text: novoTexto, edited: true } : m)));
  }, []);

  const handleDeleted = useCallback((id: string) => {
    setMessages((cur) => cur.map((m) => (m.id === id ? { ...m, text: "", mediaPath: null, deleted: true } : m)));
  }, []);

  async function retryFailed(item: FalhaEnvio) {
    if (aguardando || reenviosEmCurso.has(chave) || (item.arquivo && !item.file)) return;
    // Trava ENTRE abas (Web Locks): dentro dela releio a fila — a outra aba pode já ter
    // enviado ou descartado esta falha. A trava segura até a gravação local terminar,
    // então a segunda aba relê a fila já sem o item. Sem Web Locks, vale a trava local
    // de sempre; a chave de idempotência no servidor cobre a janela restante.
    const executar = async () => {
      if (!lerFalhas(chave).some((f) => f.id === item.id)) return; // outra aba resolveu
      reenviosEmCurso.set(chave, item.id);
      setReenviando(item.id);
      let erro = "";
      try {
        if (item.file) {
          const alvo = rotas.enviarMidia(slug, groupJidAtual);
          if (!alvo) throw new Error("O destino desta mensagem ainda não está disponível.");
          await enviarArquivo(rotas, alvo, item.file, item.text, item.quotedId, {
            idempotencia: item.id,
            contaEsperada,
          });
        } else {
          const pedido = rotas.enviarTexto(slug, groupJidAtual, item.text, {
            mentions: item.mentions,
            quotedId: item.quotedId,
          });
          if (!pedido) throw new Error("O destino desta mensagem ainda não está disponível.");
          const res = checarSessao(
            await fetch(pedido.url, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                ...pedido.body,
                idempotencia: item.id,
                ...(contaEsperada ? { contaEsperada } : {}),
              }),
            }),
            rotas,
          );
          const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
          if (!res.ok || !data.ok) throw new Error(data.error ?? erroDeEnvio(null));
        }
        setTimeout(aoEnviar, 1000);
      } catch (e) {
        erro = erroDeEnvio(e);
      } finally {
        reenviosEmCurso.delete(chave);
        setReenviando(null);
        atualizarFalhas((lista) => erro
          ? lista.map((f) => f.id === item.id ? { ...f, error: erro } : f)
          : lista.filter((f) => f.id !== item.id));
      }
    };
    if (typeof navigator !== "undefined" && navigator.locks?.request) {
      await navigator.locks.request(`wac-reenvio:${chave}`, executar);
    } else {
      await executar();
    }
  }

  return (
    <>
      <header {...(!aguardando && eventosMenu(cabecalho.abrirMenu))} className="flex min-h-16 shrink-0 items-center gap-3 border-b border-line bg-surface px-5 max-[860px]:min-h-[52px] max-[860px]:gap-1.5 max-[860px]:px-3 max-[420px]:px-2">
        <IconButton
          title="Voltar para a fila"
          aria-label="Voltar para a fila"
          onClick={() => router.push(rotas.caixa)}
          className="-ml-1 min-[861px]:hidden max-[860px]:h-10 max-[860px]:w-10"
        >
          <Icone nome="chev-l" />
        </IconButton>
        <Avatar
          nome={groupName}
          tipo={cabecalho.tipo}
          fotoUrl={cabecalho.avatarPath ? rotas.midia(cabecalho.avatarPath) : null}
          tamanho="md"
          ampliavel
          className="max-[860px]:h-7 max-[860px]:w-7"
        />
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-2">
            <h2 title={groupName} className="truncate text-[16px] font-semibold leading-tight tracking-[-0.01em] text-fg">
              {groupName}
            </h2>
            {linhaInfo && <SeloLinha rotulo={linhaInfo.rotulo} cor={linhaInfo.cor} className="max-[560px]:hidden" />}
          </div>
          <div className="truncate text-[12.5px] text-fg-faint">
            {/* No celular o prefixo some: sobra largura para o nome e para a presença/contagem. */}
            <span className="max-[860px]:hidden">
              {cabecalho.tipo === "dm"
                ? "conversa direta"
                : `grupo · ${cabecalho.pessoas} ${cabecalho.pessoas === 1 ? "pessoa" : "pessoas"}`}
              {" · "}
            </span>
            <PresenceLine
              slug={slug}
              nomeDe={nomeDe}
              fallback={
                <span>
                  <span className="font-mono tabular-nums">{contagem}</span> {totalCount === 1 ? "mensagem" : "mensagens"}
                </span>
              }
            />
          </div>
        </div>
        <IconButton
          size="sm"
          title="Buscar nesta conversa (Ctrl+F ou ⌘F)"
          aria-label="Buscar nesta conversa"
          aria-pressed={buscaAberta}
          active={buscaAberta}
          onClick={() => setBuscaAberta((v) => !v)}
        >
          <Icone nome="search" />
        </IconButton>
        {filterOptions.length > 1 && (
          <IconButton
            size="sm"
            title="Mostrar só um tipo de mídia"
            aria-label="Mostrar só um tipo de mídia"
            aria-pressed={filtroAberto || filtroAtivo}
            active={filtroAberto || filtroAtivo}
            onClick={() => setFiltroAberto((v) => !v)}
            className="max-[860px]:hidden"
          >
            <Icone nome="filter" />
          </IconButton>
        )}
        {!aguardando && cabecalho.acoes}
      </header>

      {!aguardando && gestao}

      {buscaAberta && (
        <div className="shrink-0 border-b border-line bg-surface px-5 py-2.5 max-[860px]:px-3">
          <div className="flex items-center gap-2">
            <CampoBusca
              valor={buscaTexto}
              aoMudar={setBuscaTexto}
              placeholder="Buscar mensagens ou transcrições nesta conversa…"
              rotulo="Buscar na conversa"
              className="flex-1"
            />
            <Button type="button" size="sm" variant="ghost" onClick={() => setBuscaAberta(false)}>
              Fechar
            </Button>
          </div>
          {buscaTexto.trim().length >= 2 && (
            <div className="mt-2 max-h-48 overflow-y-auto rounded-[8px] border border-line bg-surface-2">
              {buscaCarregando ? (
                <p className="px-3 py-2 text-[12px] text-fg-faint">Buscando…</p>
              ) : buscaResultados.length === 0 ? (
                <p className="px-3 py-2 text-[12px] text-fg-faint">Nenhuma mensagem encontrada.</p>
              ) : (
                <ul className="divide-y divide-line">
                  {buscaResultados.map((r) => (
                    <li key={`${r.source}-${r.id}`}>
                      <button
                        type="button"
                        onClick={() => void jumpToMessage(r.id)}
                        className="flex w-full items-baseline justify-between gap-2 px-3 py-2 text-left text-[12.5px] hover:bg-elevated"
                      >
                        <span className="min-w-0 flex-1 truncate text-fg">
                          <strong className="font-medium">
                            {autores.get(r.id)?.quem ?? autoria(r, donoLogin, false, leitor)?.quem ?? (cabecalho.tipo === "dm" ? groupName : r.senderName)}:{" "}
                          </strong>
                          {r.trecho}
                        </span>
                        <span className="shrink-0 font-mono text-[11px] text-fg-faint">
                          {r.source === "transcricao" ? "áudio · " : ""}
                          {r.timestamp.slice(0, 10)}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      )}

      {(filtroAberto || filtroAtivo) && filterOptions.length > 1 && (
        <div className="flex shrink-0 items-center gap-3 border-b border-line bg-surface px-5 py-2 max-[860px]:px-3">
          <Segmentado rotulo="Tipo de mensagem" valor={mediaFilter} aoMudar={setMediaFilter} opcoes={filterOptions} />
        </div>
      )}

      <div
        className="relative flex min-h-0 flex-1 flex-col"
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes("Files")) e.preventDefault();
        }}
        onDrop={(e) => {
          if (e.dataTransfer.files?.length) {
            e.preventDefault();
            const files = Array.from(e.dataTransfer.files);
            setDroppedFiles((d) => ({ files, nonce: (d?.nonce ?? 0) + 1 }));
          }
        }}
      >
        <div
          ref={scrollRef}
          onScroll={onScroll}
          onWheel={marcarGesto}
          onTouchMove={marcarGesto}
          onKeyDown={marcarGesto}
          onPointerDown={marcarGesto}
          className="min-h-0 flex-1 overflow-y-auto overflow-x-clip bg-bg px-7 pb-7 pt-2 [overflow-anchor:none] max-[860px]:px-4 max-[860px]:pb-5 max-[860px]:pt-1"
        >
          <div ref={conteudoRef} className="mx-auto flex max-w-[720px] flex-col">
            {hasMore && mediaFilter === "all" && shown.length > 0 && (
              <div className="mt-4 flex justify-center">
                <Button variant="ghost" size="sm" onClick={loadOlder} disabled={loadingOlder}>
                  {loadingOlder ? "Carregando…" : (
                    <>
                      Carregar anteriores
                      <span className="font-mono tabular-nums text-fg-faint">{new Intl.NumberFormat("pt-BR").format(Math.max(0, totalCount - messages.length))}</span>
                    </>
                  )}
                </Button>
              </div>
            )}
            {!hasMore && mediaFilter === "all" && shown.length > 0 && rotas.modo === "dono" && (
              <div className="mt-4 flex flex-col items-center gap-1.5">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => void buscarMaisAntigasWhatsApp()}
                  disabled={buscandoHistorico}
                >
                  {buscandoHistorico ? "Pedindo ao WhatsApp…" : "Buscar mais antigas no WhatsApp"}
                </Button>
                {avisoHistorico && (
                  <p className="max-w-[28rem] text-center text-[12px] text-fg-faint">{avisoHistorico}</p>
                )}
              </div>
            )}
            {ultimoAtendimento && !shown.some((m) => m.id === ultimoAtendimento.reabertoPorMensagem) && (
              <ObservacaoAtendimento atendimento={ultimoAtendimento} />
            )}
            {shown.length === 0 && notasInternas.length === 0 && eventosVisiveis.length === 0 ? (
              <p className="mt-16 text-center text-[13.5px] text-fg-faint">
                {mediaFilter === "all" ? "Nenhuma mensagem capturada ainda nesta conversa." : "Nada deste tipo nas mensagens carregadas."}
              </p>
            ) : (
              itens.map((item, i) => {
                const tsOf = (x: typeof item) =>
                  x.tipo === "msg" ? x.m.timestamp : x.tipo === "aviso" ? x.a.ts : x.tipo === "nota" ? x.n.timestamp : x.e.ts;
                const anterior = itens[i - 1];
                const tsAnterior = anterior ? tsOf(anterior) : null;
                const ts = tsOf(item);
                const novoDia = !tsAnterior || chaveDia(tsAnterior) !== chaveDia(ts);
                if (item.tipo === "aviso") {
                  return (
                    <Fragment key={`aviso-${item.a.ticket}`}>
                      {novoDia && <SeparadorDia iso={ts} agora={agora} />}
                      <AvisoLine aviso={item.a} />
                    </Fragment>
                  );
                }
                if (item.tipo === "nota") {
                  return (
                    <Fragment key={item.n.id}>
                      {novoDia && <SeparadorDia iso={ts} agora={agora} />}
                      <NotaLine nota={item.n} />
                    </Fragment>
                  );
                }
                if (item.tipo === "evento") {
                  return (
                    <Fragment key={`ev-${item.e.ts}-${i}`}>
                      {novoDia && <SeparadorDia iso={ts} agora={agora} />}
                      <EventoAuditoriaLine evento={item.e} />
                    </Fragment>
                  );
                }
                const m = item.m;
                return (
                  <Fragment key={m.id}>
                    {novoDia && <SeparadorDia iso={m.timestamp} agora={agora} />}
                    {unreadInfo?.firstId === m.id && (
                      <div className="my-4 flex items-center gap-3 text-[11.5px] font-medium text-accent before:h-px before:flex-1 before:bg-accent/40 after:h-px after:flex-1 after:bg-accent/40">
                        {unreadInfo.count === 1 ? "1 mensagem não lida" : `${unreadInfo.count} mensagens não lidas`}
                      </div>
                    )}
                    {ultimoAtendimento?.reabertoPorMensagem === m.id && (
                      <ObservacaoAtendimento atendimento={ultimoAtendimento} />
                    )}
                    {m.type === "call" && m.call ? (
                      <CallLine m={m} />
                    ) : (
                      <div
                        data-msg-id={m.id}
                        className={cn(
                          "flex flex-col",
                          highlightedId === m.id && "rounded-[14px] ring-2 ring-accent/70 transition-shadow",
                        )}
                      >
                        <Bubble
                          loginAtendente={loginAtendente}
                          slug={slug}
                          m={m}
                          contacts={contacts}
                          autoria={autores.get(m.id) ?? null}
                          autorCitado={m.quotedId ? autores.get(m.quotedId)?.quem ??
                            (m.autorCitado && autoria(m.autorCitado, donoLogin, false, leitor)?.quem) : undefined}
                          entrega={blocos.rotulos[m.id]}
                          continua={!novoDia && blocos.continua.has(m.id)}
                          direta={cabecalho.tipo === "dm"}
                          fresh={!initialIds.current.has(m.id)}
                          onReply={(msg) =>
                            setReplyTo({
                              id: msg.id,
                              senderName: autores.get(msg.id)?.quem ?? msg.senderName,
                              text: msg.text || `[${msg.type}]`,
                            })
                          }
                          onForward={setForwardMsg}
                          onEdited={handleEdited}
                          onDeleted={handleDeleted}
                          onJumpToMessage={jumpToMessage}
                        />
                      </div>
                    )}
                  </Fragment>
                );
              })
            )}
            {failedMsgs.map((f) => (
              <div
                key={f.id}
                className="mt-3 flex max-w-[76%] flex-col items-end self-end rounded-[12px] border border-danger/40 bg-danger-bg px-3.5 py-2.5 text-[13.5px] text-fg"
              >
                {f.arquivo && <span className="max-w-full break-words font-medium">{f.arquivo}</span>}
                {f.text && <span className="max-w-full whitespace-pre-wrap break-words">{f.text}</span>}
                {f.arquivo && !f.file && (
                  <label className="mt-2 max-w-full cursor-pointer rounded text-[12px] text-accent underline underline-offset-2 focus-within:ring-2">
                    Anexe o arquivo de novo para enviar.
                    <input
                      type="file"
                      className="sr-only"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) atualizarFalhas((lista) => lista.map((x) => x.id === f.id ? { ...x, file, arquivo: file.name || "Arquivo" } : x));
                      }}
                    />
                  </label>
                )}
                <div className="mt-2 flex flex-wrap items-center justify-end gap-2 text-[12px]">
                  <span className="text-danger">{f.error}</span>
                  <Button
                    type="button"
                    size="sm"
                    variant="subtle"
                    loading={reenviando === f.id}
                    disabled={Boolean(aguardando || reenviando || (f.arquivo && !f.file))}
                    onClick={() => void retryFailed(f)}
                  >
                    Tentar novamente
                  </Button>
                  <button
                    type="button"
                    disabled={reenviando === f.id}
                    onClick={() => atualizarFalhas((lista) => lista.filter((x) => x.id !== f.id))}
                    className="text-fg-faint hover:text-fg max-[860px]:min-h-10"
                  >
                    Descartar
                  </button>
                </div>
              </div>
            ))}
            {!falhasSalvas && (
              <p role="status" className="mt-2 self-end text-[12px] text-danger">
                Não foi possível salvar as alterações neste aparelho. Confira a conversa antes de sair.
              </p>
            )}
          </div>
        </div>

        {showJump && (
          <button
            type="button"
            onClick={jumpToBottom}
            aria-label="Descer para o fim"
            className={cn(
              "pop-in absolute bottom-4 right-5 grid h-10 w-10 place-items-center rounded-full border border-line bg-surface text-fg-dim [box-shadow:var(--float)] transition-colors hover:text-fg",
            )}
          >
            <Icone nome="download" tamanho={18} />
          </button>
        )}
      </div>

      {frasePresenca && (
        <div className="mx-auto flex w-full max-w-[776px] items-center gap-2 px-7 pb-1.5 text-[12px] text-warn max-[860px]:px-3">
          <span className="h-2 w-2 animate-pulse rounded-full bg-warn" />
          <span>{frasePresenca}</span>
        </div>
      )}

      {aguardando ? (
        <p role="status" className="px-4 py-3 text-center text-[13px] text-fg-dim">
          Você poderá atender assim que a primeira mensagem aparecer.
        </p>
      ) : <Composer
        slug={slug}
        chaveLocal={chaveLocal}
        contaEsperada={contaEsperada}
        nome={groupName}
        groupJid={groupJidAtual}
        onSent={aoEnviar}
        draft={draft}
        onPedirRascunho={rotas.recursos.copiloto ? pedirRascunho : undefined}
        onPedirResumo={onPedirResumo}
        replyTo={replyTo}
        onCancelReply={() => setReplyTo(null)}
        participantes={cabecalho.tipo === "grupo" ? participantes : undefined}
        equipeInterna={equipeInterna}
        onNotaCriada={(nota) => setNotasInternas((cur) => [...cur, nota])}
        onTypingChange={setIsTypingLocal}
        atendente={atendenteNome}
        departamento={departamentoNome}
        variaveisResposta={variaveisResposta}
        droppedFiles={droppedFiles}
        acoesBarra={acoesComposer}
        linhaInfo={linhaInfo}
        onSendFailed={(item) => atualizarFalhas((lista) =>
          incluirFalha(lista, { id: `fail-${Date.now()}-${Math.random().toString(36).slice(2)}`, ...item }),
        )}
        rascunho={
          suggest
            ? (usar) => (
                <SuggestionCard
                  key={`${suggest.id}-${pedidoRascunho?.n ?? 0}`}
                  slug={slug}
                  messageId={suggest.id}
                  followup={suggest.followup}
                  manual={suggest.manual}
                  onUseDraft={usar}
                  onEncerrar={() => setPedidoRascunho(null)}
                />
              )
            : undefined
        }
      />}

      {forwardMsg && (
        <ForwardModal
          msg={forwardMsg}
          contaEsperada={contaEsperada}
          origemValida={messages.some((m) => m.id === forwardMsg.id && !m.deleted && m.text === forwardMsg.text && m.mediaPath === forwardMsg.mediaPath)}
          onClose={() => setForwardMsg(null)}
          onForwarded={() => {
            setForwardMsg(null);
            aoEnviar();
          }}
        />
      )}
    </>
  );
}

interface Destino {
  slug: string;
  nome: string;
  jid: string | null;
  linha?: string;
}

function ForwardModal({
  msg,
  contaEsperada,
  origemValida,
  onClose,
  onForwarded,
}: {
  msg: MessageView;
  contaEsperada?: string;
  origemValida: boolean;
  onClose: () => void;
  onForwarded: () => void;
}) {
  const rotas = useRotas();
  const [alvos, setAlvos] = useState<Destino[]>([]);
  const [destino, setDestino] = useState<Destino | null>(null);
  const [busca, setBusca] = useState("");
  const [enviandoSlug, setEnviandoSlug] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const linhas = useCaixaConfirmacao()?.ultimaFila?.linhas;
  function nomeDestino(d: Destino) {
    if (!d.linha || !linhas || linhas.length < 2) return d.nome;
    return `${d.nome} · ${linhas.find((l) => l.id === d.linha)?.rotulo ?? d.linha}`;
  }

  useEffect(() => {
    let alive = true;
    const dono = rotas.modo === "dono";
    fetch(dono ? "/api/groups/summary" : rotas.fila, { cache: "no-store" })
      .then(async (res) => {
        checarSessao(res, rotas);
        if (!res.ok) throw new Error();
        const d = await res.json();
        const lista = dono ? d : d?.conversas;
        if (!alive || !Array.isArray(lista)) return;
        setAlvos(lista.map((g: { slug: string; chave?: string; name?: string; nome?: string; jid?: string; linha?: string }) => ({
          slug: g.chave ?? g.slug,
          nome: g.name ?? g.nome ?? g.slug,
          jid: g.jid ?? null,
          linha: g.linha,
        })));
      })
      .catch(() => { if (alive) setErro("Não foi possível carregar os destinos."); });
    return () => {
      alive = false;
    };
  }, [rotas]);

  const filtrados = useMemo(() => alvos.filter((a) => casaBusca(a.nome, busca)).slice(0, 60), [alvos, busca]);

  async function confirmarEnvio() {
    if (enviandoSlug || !destino || !origemValida) return;
    const { slug, jid } = destino;
    const texto = msg.text?.trim() ?? "";
    setEnviandoSlug(slug);
    setErro(null);
    try {
      if (msg.mediaPath) {
        const alvo = rotas.enviarMidia(slug, jid);
        if (!alvo) throw new Error("Destino indisponível para este chat.");
        const res = checarSessao(await fetch(rotas.midia(msg.mediaPath)), rotas);
        if (!res.ok || res.headers.get("Content-Type")?.includes("text/html")) throw new Error("Não foi possível abrir o arquivo.");
        const arquivo = await res.blob();
        if (!arquivo.size || arquivo.size > 64 * 1024 * 1024) throw new Error("Arquivo vazio ou maior que 64 MB.");
        const file = new File([arquivo], baseName(msg.mediaPath), { type: arquivo.type });
        await enviarArquivo(rotas, alvo, file, texto, undefined, contaEsperada ? { contaEsperada } : undefined);
      } else {
        const pedido = texto && rotas.enviarTexto(slug, jid, texto);
        if (!pedido) throw new Error("Destino ou mensagem indisponível.");
        const res = checarSessao(
          await fetch(pedido.url, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ ...pedido.body, ...(contaEsperada ? { contaEsperada } : {}) }),
          }), rotas,
        );
        const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
        if (!res.ok || !data.ok) throw new Error(data.error ?? "Falha ao encaminhar.");
      }
      onForwarded();
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Erro ao encaminhar.");
      setEnviandoSlug(null);
    }
  }

  return (
    <DialogoCaixa titulo="Encaminhar mensagem" fechar={onClose} ocupado={Boolean(enviandoSlug)}>
      {!origemValida ? (
        <p role="alert" className="text-danger">A mensagem mudou ou foi apagada. Confira a conversa antes de encaminhar.</p>
      ) : destino ? (
        <>
          <p className="mb-3 text-sm text-fg-dim">Encaminhar para <strong className="text-fg">{nomeDestino(destino)}</strong>?</p>
          <div className="max-h-[40dvh] overflow-y-auto rounded-control border border-line bg-surface-2 p-3 text-sm">
            {msg.mediaPath && <p className="font-medium">Arquivo · {baseName(msg.mediaPath)}</p>}
            {msg.text && <p className="whitespace-pre-wrap">{msg.text}</p>}
          </div>
          <div className="mt-4 flex flex-wrap justify-end gap-2">
            <Button variant="ghost" disabled={Boolean(enviandoSlug)} onClick={() => { setDestino(null); setErro(null); }}>Voltar</Button>
            <Button onClick={() => void confirmarEnvio()} loading={Boolean(enviandoSlug)}>Encaminhar</Button>
          </div>
        </>
      ) : (
        <>
          <CampoBusca valor={busca} aoMudar={setBusca} placeholder="Buscar conversa destino…" rotulo="Buscar conversa" />
          <ul className="mt-2 max-h-[55dvh] divide-y divide-line overflow-y-auto">
            {filtrados.length === 0 && !erro && <li className="px-4 py-8 text-center text-sm text-fg-faint">Nenhuma conversa encontrada.</li>}
            {filtrados.map((a) => (
              <li key={a.slug}>
                <button type="button" onClick={() => setDestino(a)}
                  className="flex w-full items-center gap-3 rounded-control px-2 py-2.5 text-left text-sm text-fg hover:bg-surface-2">
                  <Avatar nome={a.nome} tipo={/^(?:.+--)?dm-/.test(a.slug) ? "dm" : "grupo"} tamanho="sm" />
                  <span className="min-w-0 flex-1 break-words">{nomeDestino(a)}</span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      {erro && <p role="alert" className="mt-2 text-sm text-danger">{erro}</p>}
    </DialogoCaixa>
  );
}
