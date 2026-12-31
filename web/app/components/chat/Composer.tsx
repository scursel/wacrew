"use client";

import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { casaBusca } from "@/lib/busca";
import { atributosDoCampo } from "@/lib/campo-envio";
import { extensaoDoAudio } from "@/lib/caixa";
import type { NotaInterna } from "@/lib/notas-internas";
import { ehPonteiroGrosso } from "@/lib/ponteiro-grosso";
import { buscarCatalogo, resumoPrecoItem, textoPrecoItem, type ItemCatalogo } from "@/lib/catalogo-busca";
import { interpolarResposta, type RespostaPronta } from "@/lib/respostas-prontas-interp";
import { checarSessao, useRotas } from "../RotasPainel";
import { enviarArquivo, kindOf } from "./enviar-arquivo";
import { enviarTexto } from "./enviar-texto";
import { erroDeEnvio, type FalhaEnvio, novoIdEnvio } from "./falhas-envio";
import { type AnexoPendente, campoDaReserva, gravarRascunho, legendaDoAnexo, lerRascunho, mencoesDoTexto, removerRascunho, reservaEnvio } from "./rascunhos";
import { Button, IconButton, Icone } from "../ui";

/* Compositor da conversa: rascunho da IA, bandeja de anexos múltiplos + drag-and-drop,
   áudio PTT, rascunho em localStorage, emoji picker, @participante, /respostas e reply. */

const ALTURA_MAX = 160;

const EMOJIS = [
  "😀", "😂", "🥹", "😊", "😍", "🥰", "😘", "😎",
  "🤩", "🥳", "🤔", "😅", "😭", "🤯", "😤", "🫡",
  "👍", "👎", "👏", "🙌", "🤝", "💪", "👌", "🙏",
  "❤️", "🔥", "💯", "✅", "❌", "⚠️", "🎉", "🚀",
  "⚡", "🚗", "🔧", "🛠️", "🛞", "⛽", "📅", "⏰",
  "📞", "📍", "💬", "📎", "📸", "🎥", "📄", "👋",
];

interface PendingAttachment extends AnexoPendente {
  url: string | null;
  kind: "image" | "video" | "audio" | "document";
}

function anexo(file: File, id = novoIdEnvio(), caption = ""): PendingAttachment {
  const kind = kindOf(file);
  const url = kind === "image" || kind === "video" ? URL.createObjectURL(file) : null;
  return { id, file, url, kind, caption };
}

export interface ReplyTarget {
  id: string;
  senderName: string;
  text: string;
}

export interface ParticipanteGrupo {
  id: string;
  nome: string;
  /** JID completo (com `@lid` ou `@s.whatsapp.net`), quando conhecido. */
  jid?: string;
}

function formatTimer(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

export interface MembroEquipeInterna {
  login: string;
  nome: string;
}

export function Composer({
  slug,
  chaveLocal,
  contaEsperada,
  groupJid,
  nome,
  onSent,
  draft,
  rascunho,
  onPedirRascunho,
  onPedirResumo,
  replyTo,
  onCancelReply,
  participantes,
  equipeInterna,
  onNotaCriada,
  onTypingChange,
  atendente,
  departamento,
  variaveisResposta,
  droppedFiles,
  onSendFailed,
  acoesBarra,
  linhaInfo,
}: {
  slug: string;
  chaveLocal: string;
  /** Identidade da conta esperada no servidor (área de atendimento): aba de outra conta não envia. */
  contaEsperada: string;
  groupJid: string | null;
  nome: string;
  onSent: () => void;
  draft?: { text: string; nonce: number } | null;
  rascunho?: (usar: (texto: string) => void) => ReactNode;
  onPedirRascunho?: () => void;
  onPedirResumo?: () => void;
  replyTo?: ReplyTarget | null;
  onCancelReply?: () => void;
  participantes?: ParticipanteGrupo[];
  equipeInterna?: MembroEquipeInterna[];
  onNotaCriada?: (nota: NotaInterna) => void;
  onTypingChange?: (typing: boolean) => void;
  atendente?: string | null;
  departamento?: string | null;
  /** Variáveis {{veiculo}}/{{placa}}/{{medida_pneu}}/{{proxima_revisao}} das respostas prontas. */
  variaveisResposta?: { veiculo?: string; placa?: string; medida_pneu?: string; proxima_revisao?: string };
  droppedFiles?: { files: File[]; nonce: number } | null;
  onSendFailed: (item: FalhaEnvio) => boolean;
  /** Ações rápidas da conversa (ex.: Assumir atendimento / Resolver) na barra superior do compositor. */
  acoesBarra?: ReactNode;
  /** Linha desta conversa quando a instalação tem >1 (multi-linha): rótulo fixo, sem seletor — a resposta sai sempre por ela. */
  linhaInfo?: { rotulo: string; cor?: string | null; ultimos4?: string } | null;
}) {
  const rotas = useRotas();
  const [modoNota, setModoNota] = useState(false);
  // ≤860px o placeholder longo virava duas linhas fixas: versão curta, sem perder o atalho.
  const [estreito, setEstreito] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 860px)");
    const ler = () => setEstreito(mq.matches);
    ler();
    mq.addEventListener("change", ler);
    return () => mq.removeEventListener("change", ler);
  }, []);
  const draftKey = modoNota ? `wac-nota:${chaveLocal}` : `wac-draft:${chaveLocal}`;
  const draftKeyRef = useRef(draftKey);
  draftKeyRef.current = draftKey;
  const [rascunhoCarregado, setRascunhoCarregado] = useState("");
  const [armazenamento, setArmazenamento] = useState<ReturnType<typeof gravarRascunho>>("local");
  const [reserva, setReserva] = useState<FalhaEnvio | null>(null);
  const campoReservaRef = useRef<string | undefined>(undefined);
  const [reservaSalva, setReservaSalva] = useState(false);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingAttachment[]>([]);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [iaMenuOpen, setIaMenuOpen] = useState(false);
  const iaMenuRef = useRef<HTMLDivElement>(null);
  const [respostas, setRespostas] = useState<RespostaPronta[]>([]);
  const [catalogoItens, setCatalogoItens] = useState<ItemCatalogo[] | null>(null);
  const [cursorPos, setCursorPos] = useState(0);
  const [pickerIndex, setPickerIndex] = useState(0);

  // Gravação PTT
  const [hasMic, setHasMic] = useState(false);
  const [recState, setRecState] = useState<"idle" | "recording" | "preview">("idle");
  const [recSeconds, setRecSeconds] = useState(0);
  const [recBlob, setRecBlob] = useState<Blob | null>(null);
  const [recUrl, setRecUrl] = useState<string | null>(null);
  const mediaRecRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);

  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!iaMenuOpen) return;
    const onPointer = (e: PointerEvent) => {
      if (!iaMenuRef.current?.contains(e.target as Node)) setIaMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setIaMenuOpen(false);
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [iaMenuOpen]);
  const taRef = useRef<HTMLTextAreaElement>(null);
  const mentionsRef = useRef<Map<string, string>>(new Map()); // nome -> jid
  const pendingRef = useRef<PendingAttachment[]>([]);
  pendingRef.current = pending;

  const semDestino = !rotas.enviarTexto(slug, groupJid, "x");

  useEffect(() => {
    setHasMic(typeof MediaRecorder !== "undefined" && Boolean(navigator.mediaDevices?.getUserMedia));
  }, []);

  // A chave da nota é distinta, inclusive quando a confirmação chega depois da troca de modo.
  useEffect(() => {
    setText(lerRascunho(draftKey));
    setError(null);
    setRascunhoCarregado(draftKey);
    const concluir = (e: Event) => setText((prev) => prev.trim() === (e as CustomEvent<string>).detail ? "" : prev);
    window.addEventListener(draftKey, concluir);
    return () => window.removeEventListener(draftKey, concluir);
  }, [draftKey]);

  // A resposta pode chegar após trocar de conversa ou já ter escrito outro rascunho.
  function concluirRascunho(enviado: string) {
    removerRascunho(draftKey, enviado);
    window.dispatchEvent(new CustomEvent(draftKey, { detail: enviado }));
  }

  // A imagem colada pertence só à conversa em que foi colada, mesmo se o JID resolver depois.
  // biome-ignore lint/correctness/useExhaustiveDependencies: só na troca de conversa
  useEffect(() => {
    setPending((prev) => {
      for (const item of prev) if (item.url) URL.revokeObjectURL(item.url);
      return [];
    });
  }, [slug]);

  // A Timeline remonta por conta, linha e conversa. Só restaura o que não coube na fila.
  useEffect(() => {
    let ativa = true;
    const chave = `wac-draft:${chaveLocal}`;
    const inicial = lerRascunho(chave);
    reservaEnvio(chaveLocal).then((item) => {
      if (!ativa || !item) return;
      campoReservaRef.current = item.campo;
      if (item.mencoesDoCampo instanceof Map && !mentionsRef.current.size) {
        mentionsRef.current = new Map(item.mencoesDoCampo);
      }
      setReserva(item);
      setReservaSalva(true);
      if (item.file) {
        const salvos = item.anexos.map((a) => anexo(a.file, a.id, a.caption));
        setPending((lista) => [...salvos, ...lista]);
      }
      if (draftKeyRef.current === chave) {
        const recuperado = lerRascunho(chave, campoDaReserva(item));
        setText((atual) => atual === inicial ? recuperado : atual);
      }
    }).catch(() => { /* navegador sem IndexedDB */ });
    return () => { ativa = false; };
  }, [chaveLocal]);

  // Ao abrir/trocar de conversa, o cursor já fica na caixa de texto pra digitar na hora.
  useEffect(() => {
    const id = requestAnimationFrame(() => taRef.current?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(id);
  }, [slug]);

  useEffect(() => {
    if (rascunhoCarregado !== draftKey) return;
    setArmazenamento(gravarRascunho(draftKey, text));
  }, [draftKey, text, rascunhoCarregado]);

  // Notifica digitação apenas quando respondendo ao cliente.
  useEffect(() => {
    if (!onTypingChange) return;
    if (modoNota || !text.trim()) {
      onTypingChange(false);
      return;
    }
    onTypingChange(true);
    const t = setTimeout(() => onTypingChange(false), 3000);
    return () => clearTimeout(t);
  }, [text, modoNota, onTypingChange]);

  useEffect(() => {
    return () => {
      onTypingChange?.(false);
    };
  }, [onTypingChange]);

  // Carrega respostas prontas.
  useEffect(() => {
    let alive = true;
    fetch(rotas.respostasProntas, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : []))
      .then((data: RespostaPronta[]) => {
        if (alive && Array.isArray(data)) setRespostas(data);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [rotas.respostasProntas]);

  // Cresce o textarea até ALTURA_MAX.
  // biome-ignore lint/correctness/useExhaustiveDependencies: mede de novo a cada texto
  useEffect(() => {
    const ta = taRef.current;
    if (!ta) return;
    ta.style.height = "auto";
    ta.style.height = `${Math.min(ALTURA_MAX, ta.scrollHeight)}px`;
  }, [text]);

  const reservaUsaCampo = reserva !== null && campoDaReserva({ ...reserva, anexos: pending }) !== undefined;

  function editarTexto(texto: string) {
    if (!modoNota && mentionsRef.current.size) {
      mentionsRef.current = mencoesDoTexto(texto, mentionsRef.current);
    }
    if (!modoNota && reservaUsaCampo) {
      if (!reserva.file && !texto.trim()) limparReserva();
      else void salvarReserva(reserva, reserva.file ? pending : [], texto);
    }
    setText(texto);
  }

  function usar(texto: string) {
    editarTexto(texto);
    requestAnimationFrame(() => taRef.current?.focus());
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: reaplica só quando o nonce muda
  useEffect(() => {
    if (draft?.text) usar(draft.text);
  }, [draft?.nonce]);

  // Foca textarea ao clicar em Responder.
  useEffect(() => {
    if (replyTo) requestAnimationFrame(() => taRef.current?.focus());
  }, [replyTo]);

  function atualizarBandeja(lista: PendingAttachment[]) {
    pendingRef.current = lista;
    setPending(lista);
    if (reserva?.file && lista[0]?.id === reserva.id) {
      // A bandeja continua visível na nota, mas a legenda pertence à resposta.
      void salvarReserva(reserva, lista, modoNota ? campoReservaRef.current : text);
    }
  }

  function enqueueFiles(files: FileList | File[]) {
    const arr = Array.from(files).filter((f) => f.size > 0);
    if (arr.length === 0) return;
    const novos = arr.map((file) => anexo(file));
    atualizarBandeja([...pendingRef.current, ...novos]);
  }

  // Arquivos soltos na área do chat.
  // biome-ignore lint/correctness/useExhaustiveDependencies: dispara somente no nonce de drop
  useEffect(() => {
    if (droppedFiles?.files?.length) enqueueFiles(droppedFiles.files);
  }, [droppedFiles?.nonce]);

  function removePending(id: string) {
    if (reserva?.id === id) limparReserva();
    const target = pendingRef.current.find((p) => p.id === id);
    if (target?.url) URL.revokeObjectURL(target.url);
    atualizarBandeja(pendingRef.current.filter((p) => p.id !== id));
  }

  function updatePendingCaption(id: string, caption: string) {
    atualizarBandeja(pendingRef.current.map((p) => (p.id === id ? { ...p, caption } : p)));
  }

  // Cleanup de ObjectURLs e gravação ao desmontar.
  useEffect(() => {
    return () => {
      for (const item of pendingRef.current) {
        if (item.url) URL.revokeObjectURL(item.url);
      }
      if (mediaRecRef.current && mediaRecRef.current.state !== "inactive") {
        mediaRecRef.current.stop();
      }
      streamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  useEffect(() => {
    return () => {
      if (recUrl) URL.revokeObjectURL(recUrl);
    };
  }, [recUrl]);

  useEffect(() => {
    if (recState !== "recording") return;
    const id = setInterval(() => setRecSeconds((s) => s + 1), 1000);
    return () => clearInterval(id);
  }, [recState]);

  function onPaste(e: React.ClipboardEvent) {
    if (sending) {
      setError("o envio anterior ainda está saindo — cole a imagem de novo em instantes.");
      return;
    }
    const files = Array.from(e.clipboardData.items)
      .filter((it) => it.kind === "file")
      .map((it) => it.getAsFile())
      .filter((f): f is File => Boolean(f));
    if (files.length === 0) return;
    e.preventDefault();
    enqueueFiles(files);
  }

  // Detecção de /atalho ou @participante / @equipe antes do cursor.
  const activeTrigger = useMemo(() => {
    const before = text.slice(0, cursorPos);
    if (!modoNota) {
      const precoSlash = /(?:^|\s)\/(preco(?:\s+[^\n]*)?)$/i.exec(before);
      if (precoSlash) {
        return { type: "slash" as const, query: precoSlash[1] ?? "", start: before.length - (precoSlash[1]?.length ?? 0) - 1, end: cursorPos };
      }
      const slash = /(?:^|\s)\/([^\s/]*)$/.exec(before);
      if (slash) {
        return { type: "slash" as const, query: slash[1] ?? "", start: before.length - (slash[1]?.length ?? 0) - 1, end: cursorPos };
      }
      if (participantes && participantes.length > 0) {
        const at = /(?:^|\s)@([^\s@]*)$/.exec(before);
        if (at) {
          return { type: "mention" as const, query: at[1] ?? "", start: before.length - (at[1]?.length ?? 0) - 1, end: cursorPos };
        }
      }
    } else if (equipeInterna && equipeInterna.length > 0) {
      const at = /(?:^|\s)@([^\s@]*)$/.exec(before);
      if (at) {
        return { type: "team_mention" as const, query: at[1] ?? "", start: before.length - (at[1]?.length ?? 0) - 1, end: cursorPos };
      }
    }
    return null;
  }, [text, cursorPos, participantes, equipeInterna, modoNota]);

  const slashMatches = useMemo(() => {
    if (activeTrigger?.type !== "slash") return [];
    const q = activeTrigger.query;
    return respostas.filter((r) => casaBusca([r.atalho, r.titulo, r.texto], q)).slice(0, 8);
  }, [activeTrigger, respostas]);

  // /preco <busca>: catálogo de preços sugerindo o texto pronto (F7 do item 11).
  const precoBusca = useMemo(() => {
    if (activeTrigger?.type !== "slash") return null;
    const m = /^preco(?:\s+(.*))?$/i.exec(activeTrigger.query);
    return m ? (m[1] ?? "") : null;
  }, [activeTrigger]);

  const precoMatches = useMemo(
    () => (precoBusca === null || !catalogoItens ? [] : buscarCatalogo(catalogoItens, precoBusca)),
    [precoBusca, catalogoItens],
  );

  useEffect(() => {
    if (precoBusca === null || catalogoItens) return;
    let alive = true;
    const url = rotas.modo === "atendimento" ? "/api/atendimento/catalogo" : "/api/catalogo";
    fetch(url, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { itens?: ItemCatalogo[] } | null) => {
        if (alive) setCatalogoItens(Array.isArray(d?.itens) ? d.itens : []);
      })
      .catch(() => {
        if (alive) setCatalogoItens([]);
      });
    return () => {
      alive = false;
    };
  }, [precoBusca, catalogoItens, rotas.modo]);

  const mentionMatches = useMemo(() => {
    if (activeTrigger?.type !== "mention" || !participantes) return [];
    const q = activeTrigger.query;
    return participantes.filter((p) => casaBusca(p.nome, q)).slice(0, 8);
  }, [activeTrigger, participantes]);

  const teamMentionMatches = useMemo(() => {
    if (activeTrigger?.type !== "team_mention" || !equipeInterna) return [];
    const q = activeTrigger.query;
    return equipeInterna.filter((m) => casaBusca([m.nome, m.login], q)).slice(0, 8);
  }, [activeTrigger, equipeInterna]);

  const dropdownItemsCount =
    activeTrigger?.type === "slash"
      ? precoBusca !== null
        ? precoMatches.length
        : slashMatches.length
      : activeTrigger?.type === "mention"
        ? mentionMatches.length
        : activeTrigger?.type === "team_mention"
          ? teamMentionMatches.length
          : 0;

  useEffect(() => {
    setPickerIndex(0);
  }, [activeTrigger?.type, activeTrigger?.query]);

  function applySlash(item: RespostaPronta) {
    if (!activeTrigger) return;
    const interpolated = interpolarResposta(item.texto, {
      nome,
      atendente: atendente ?? "",
      departamento: departamento ?? "",
      veiculo: variaveisResposta?.veiculo ?? "",
      placa: variaveisResposta?.placa ?? "",
      medida_pneu: variaveisResposta?.medida_pneu ?? "",
      proxima_revisao: variaveisResposta?.proxima_revisao ?? "",
    });
    const next = text.slice(0, activeTrigger.start) + interpolated + text.slice(activeTrigger.end);
    editarTexto(next);
    const nextPos = activeTrigger.start + interpolated.length;
    requestAnimationFrame(() => {
      taRef.current?.focus();
      taRef.current?.setSelectionRange(nextPos, nextPos);
      setCursorPos(nextPos);
    });
  }

  function applyPreco(item: ItemCatalogo) {
    if (!activeTrigger) return;
    const inserted = textoPrecoItem(item);
    const next = text.slice(0, activeTrigger.start) + inserted + text.slice(activeTrigger.end);
    editarTexto(next);
    const nextPos = activeTrigger.start + inserted.length;
    requestAnimationFrame(() => {
      taRef.current?.focus();
      taRef.current?.setSelectionRange(nextPos, nextPos);
      setCursorPos(nextPos);
    });
  }

  function applyMention(p: ParticipanteGrupo) {
    if (!activeTrigger) return;
    // O JID vem com o domínio real (@lid em grupo com LID): forçar @s.whatsapp.net quebrava a menção.
    const jid = p.jid?.includes("@") ? p.jid : p.id.includes("@") ? p.id : `${p.id}@s.whatsapp.net`;
    mentionsRef.current.set(p.nome, jid);
    const inserted = `@${p.nome} `;
    const next = text.slice(0, activeTrigger.start) + inserted + text.slice(activeTrigger.end);
    editarTexto(next);
    const nextPos = activeTrigger.start + inserted.length;
    requestAnimationFrame(() => {
      taRef.current?.focus();
      taRef.current?.setSelectionRange(nextPos, nextPos);
      setCursorPos(nextPos);
    });
  }

  function applyTeamMention(m: MembroEquipeInterna) {
    if (!activeTrigger) return;
    const inserted = `@${m.login} `;
    const next = text.slice(0, activeTrigger.start) + inserted + text.slice(activeTrigger.end);
    editarTexto(next);
    const nextPos = activeTrigger.start + inserted.length;
    requestAnimationFrame(() => {
      taRef.current?.focus();
      taRef.current?.setSelectionRange(nextPos, nextPos);
      setCursorPos(nextPos);
    });
  }

  function insertEmoji(emoji: string) {
    const ta = taRef.current;
    const start = ta?.selectionStart ?? text.length;
    const end = ta?.selectionEnd ?? text.length;
    const next = text.slice(0, start) + emoji + text.slice(end);
    editarTexto(next);
    setEmojiOpen(false);
    const pos = start + emoji.length;
    requestAnimationFrame(() => {
      ta?.focus();
      ta?.setSelectionRange(pos, pos);
      setCursorPos(pos);
    });
  }

  async function startRecording() {
    if (!hasMic || recState !== "idle" || semDestino || sending) return;
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      chunksRef.current = [];
      const mr = new MediaRecorder(stream);
      mediaRecRef.current = mr;
      mr.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data);
      };
      mr.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
        const mime = mr.mimeType || "audio/webm";
        const blob = new Blob(chunksRef.current, { type: mime });
        if (blob.size > 0) {
          setRecBlob(blob);
          setRecUrl(URL.createObjectURL(blob));
          setRecState("preview");
        } else {
          setRecState("idle");
        }
      };
      mr.start();
      setRecSeconds(0);
      setRecState("recording");
    } catch {
      setError("Não foi possível acessar o microfone.");
    }
  }

  function stopRecording() {
    if (mediaRecRef.current && mediaRecRef.current.state !== "inactive") {
      mediaRecRef.current.stop();
    }
  }

  function cancelRecording() {
    if (mediaRecRef.current && mediaRecRef.current.state !== "inactive") {
      mediaRecRef.current.onstop = null;
      mediaRecRef.current.stop();
    }
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    chunksRef.current = [];
    setRecBlob(null);
    setRecUrl(null);
    setRecState("idle");
    setRecSeconds(0);
  }

  function limparReserva() {
    if (!reserva) return;
    if (!reserva.file && text.trim() === reserva.text) mentionsRef.current.clear();
    setReserva(null);
    if (!reservaSalva) return;
    void reservaEnvio(chaveLocal, null, reserva.id).catch(() => setError("Não foi possível limpar a cópia local. Confira a conversa antes de reenviar."));
  }

  async function salvarReserva(item: FalhaEnvio, fila: AnexoPendente[], campo?: string) {
    const anexos = fila.map(({ id, file, caption }) => ({ id, file, caption }));
    campoReservaRef.current = campo;
    const mencoesDoCampo = item.file ? undefined : mencoesDoTexto(campo ?? item.text, mentionsRef.current);
    try {
      await reservaEnvio(chaveLocal, { ...item, anexos, campo, mencoesDoCampo });
      setReservaSalva(true);
    } catch {
      setReservaSalva(false);
    }
  }

  async function registrarFalha(item: FalhaEnvio, fila: AnexoPendente[] = []) {
    if (onSendFailed(item)) return true;
    await salvarReserva(item, fila);
    setReserva(item);
    return false;
  }

  async function sendAudio() {
    if (!recBlob || sending) return;
    const file = new File([recBlob], `audio-${Date.now()}.${extensaoDoAudio(recBlob.type)}`, { type: recBlob.type || "audio/webm" });
    const item = anexo(file);
    const resultado = await sendSingleFile([item, ...pending], "", replyTo?.id);
    if (resultado === "falha-sem-salvar") setPending((lista) => [item, ...lista]);
    else onCancelReply?.();
    cancelRecording();
    if (resultado === "enviado") setTimeout(onSent, 1200);
  }

  async function sendSingleFile(
    fila: AnexoPendente[],
    caption: string,
    quotedId?: string,
  ): Promise<"enviado" | "falha-salva" | "falha-sem-salvar"> {
    const { file, id } = fila[0]!;
    const alvo = rotas.enviarMidia(slug, groupJid);
    setSending(true);
    setError(null);
    try {
      if (!alvo) throw new Error("O destino desta mensagem ainda não está disponível.");
      await enviarArquivo(rotas, alvo, file, caption, quotedId, { idempotencia: id, contaEsperada });
      return "enviado";
    } catch (e) {
      const salva = await registrarFalha({ id, text: caption, quotedId, arquivo: file.name || "Arquivo", file, error: erroDeEnvio(e) }, fila);
      return salva ? "falha-salva" : "falha-sem-salvar";
    } finally {
      setSending(false);
    }
  }

  async function sendNota() {
    const body = text.trim();
    if (!body || sending) return;
    setSending(true);
    setError(null);
    try {
      const res = checarSessao(
        await fetch("/api/atendimento/notas-internas", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ slug, texto: body, contaEsperada }),
        }),
        rotas,
      );
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; nota?: NotaInterna; error?: string };
      if (!res.ok || !data.ok || !data.nota) throw new Error(data.error ?? "falha ao salvar nota");
      concluirRascunho(body);
      onNotaCriada?.(data.nota);
    } catch (e) {
      setError(e instanceof Error ? e.message : "erro ao salvar nota");
    } finally {
      setSending(false);
    }
  }

  async function submit() {
    if (sending) return;
    if (modoNota) {
      await sendNota();
      return;
    }
    if (semDestino) return;
    if (pending.length > 0) {
      const items = [...pending];
      const fallbackCaption = text.trim();
      for (let i = 0; i < items.length; i++) {
        const item = items[i]!;
        const { legenda: cap, usouCampo } = legendaDoAnexo(item.kind, item.caption, i === 0 ? fallbackCaption : "");
        const anterior = reserva?.id === item.id ? reserva : null;
        const citado = i === 0 ? replyTo?.id ?? anterior?.quotedId : undefined;
        const id = anterior && (anterior.text !== cap || anterior.quotedId !== citado) ? novoIdEnvio() : item.id;
        const resultado = await sendSingleFile([{ ...item, id }, ...items.slice(i + 1)], cap, citado);
        if (resultado === "falha-sem-salvar" && id !== item.id) {
          setPending((lista) => lista.map((p) => p.id === item.id ? { ...p, id } : p));
        }
        if (resultado !== "falha-sem-salvar") removePending(item.id);
        if (i === 0 && resultado !== "falha-sem-salvar") {
          if (usouCampo) concluirRascunho(fallbackCaption);
          onCancelReply?.();
        }
        if (resultado !== "enviado") return;
      }
      setTimeout(onSent, 1200);
      return;
    }
    await sendText();
  }

  async function sendText() {
    const body = text.trim();
    const anterior = reserva && !reserva.arquivo && reserva.text === body ? reserva : null;
    const ativas = mencoesDoTexto(body, mentionsRef.current);
    const mentions = ativas.size ? [...ativas.values()] : anterior?.mentions;
    const quotedId = replyTo?.id ?? anterior?.quotedId;
    const pedido = body ? rotas.enviarTexto(slug, groupJid, body, { mentions, quotedId }) : null;
    if (!pedido || sending) return;
    const mesmaTentativa = anterior && anterior.quotedId === quotedId &&
      JSON.stringify(anterior.mentions ?? []) === JSON.stringify(mentions ?? []);
    const id = mesmaTentativa ? anterior.id : novoIdEnvio();
    const focoNoCampo = document.activeElement === taRef.current;
    setSending(true);
    setError(null);
    // Só limpa o rascunho quando o envio saiu ou a falha ficou gravada: com a cota do
    // navegador cheia, limpar aqui apagaria o único texto que existe.
    let podeLimpar = false;
    try {
      await enviarTexto(rotas, pedido, id, contaEsperada);
      podeLimpar = true;
      setTimeout(onSent, 1000);
    } catch (e) {
      podeLimpar = await registrarFalha({ id, text: body, quotedId, mentions, error: erroDeEnvio(e) });
    } finally {
      if (podeLimpar) {
        limparReserva();
        concluirRascunho(body);
        mentionsRef.current.clear();
        onCancelReply?.();
      }
      setSending(false);
      if (focoNoCampo && !semDestino) requestAnimationFrame(() => taRef.current?.focus());
    }
  }

  return (
    <div
      className="shrink-0 bg-bg px-7 pb-5 max-[860px]:px-3 max-[860px]:pb-2 max-[860px]:pt-2"
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes("Files")) e.preventDefault();
      }}
      onDrop={(e) => {
        if (e.dataTransfer.files?.length) {
          e.preventDefault();
          enqueueFiles(e.dataTransfer.files);
        }
      }}
    >
      {linhaInfo && !modoNota && (
        <p className="mx-auto max-w-[720px] pb-1.5 text-[12px] text-fg-faint">
          Respondendo por <span className="font-medium text-fg-dim">{linhaInfo.rotulo}</span>
          {linhaInfo.ultimos4 ? <span className="font-mono tabular-nums"> ••{linhaInfo.ultimos4}</span> : null}
        </p>
      )}
      <div
        className={`relative mx-auto max-w-[720px] rounded-[12px] border transition-[border-color,box-shadow,background-color] ${
          modoNota
            ? "border-warn/60 bg-warn-bg/35 focus-within:border-warn focus-within:shadow-[0_0_0_3px_color-mix(in_srgb,var(--color-warn)_20%,transparent)]"
            : "border-line-2 bg-surface focus-within:border-accent focus-within:shadow-[0_0_0_3px_var(--color-accent-soft)]"
        }`}
      >
        <div className="flex flex-wrap items-center gap-1 border-b border-line/70 px-2.5 py-1.5 text-[12px] max-[860px]:flex-nowrap max-[860px]:px-2 max-[860px]:py-1">
          <div role="radiogroup" aria-label="Modo do compositor" className="inline-flex min-w-0 items-center gap-1">
            <button
              type="button"
              role="radio"
              aria-checked={!modoNota}
              onClick={() => {
                setModoNota(false);
                setError(null);
              }}
              className={`inline-flex min-h-7 items-center whitespace-nowrap rounded-[6px] px-2.5 py-1 font-medium transition-colors max-[860px]:min-h-9 max-[860px]:px-2 ${
                !modoNota ? "bg-surface-2 text-fg" : "text-fg-faint hover:text-fg"
              }`}
            >
              Responder<span className="max-[860px]:hidden">&nbsp;ao cliente</span>
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={modoNota}
              onClick={() => {
                setModoNota(true);
                setError(null);
                setEmojiOpen(false);
                setIaMenuOpen(false);
              }}
              className={`inline-flex min-h-7 items-center gap-1.5 whitespace-nowrap rounded-[6px] px-2.5 py-1 font-medium transition-colors max-[860px]:min-h-9 max-[860px]:px-2 ${
                modoNota ? "bg-warn-bg text-warn ring-1 ring-warn/35" : "text-fg-faint hover:text-fg"
              }`}
            >
              <Icone nome="lock" tamanho={12} />
              Nota privada
            </button>
          </div>
          {modoNota && (
            <span className="truncate text-[11.5px] text-warn max-[860px]:hidden">
              Só a equipe vê · nunca vai pro WhatsApp
            </span>
          )}
          {/* ≤860px Assumir/Resolver moram no painel de gestão (passados pelo GroupWorkspace). */}
          {acoesBarra && <div className="ml-auto flex shrink-0 items-center gap-1.5 max-[860px]:hidden">{acoesBarra}</div>}
        </div>
        {/* Dropdown de /respostas ou @participantes */}
        {dropdownItemsCount > 0 && (
          <div
            role="listbox"
            className="absolute bottom-full left-0 right-0 z-30 mb-1.5 max-h-60 overflow-y-auto rounded-[10px] border border-line bg-surface p-1 [box-shadow:var(--float)]"
          >
            {activeTrigger?.type === "slash" &&
              precoBusca !== null &&
              precoMatches.map((item, idx) => (
                <button
                  key={item.id}
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    applyPreco(item);
                  }}
                  className={`flex w-full items-start gap-2.5 rounded-[7px] px-2.5 py-2 text-left text-[13px] max-[860px]:min-h-10 ${
                    idx === pickerIndex ? "bg-accent-soft text-fg" : "hover:bg-surface-2"
                  }`}
                >
                  <code className="shrink-0 rounded-tag bg-elevated px-1.5 py-0.5 font-mono text-[11.5px] text-accent">
                    /preço
                  </code>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium text-fg">
                      {item.servico}
                      {item.medida && <span className="ml-1.5 font-mono font-normal text-fg-dim">{item.medida}</span>}
                      {item.marca && <span className="ml-1.5 font-normal text-fg-faint">· {item.marca}</span>}
                    </span>
                    <span className="block truncate text-[12px] text-fg-faint">{resumoPrecoItem(item)}</span>
                  </span>
                </button>
              ))}
            {activeTrigger?.type === "slash" &&
              precoBusca === null &&
              slashMatches.map((item, idx) => (
                <button
                  key={item.id}
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    applySlash(item);
                  }}
                  className={`flex w-full items-start gap-2.5 rounded-[7px] px-2.5 py-2 text-left text-[13px] max-[860px]:min-h-10 ${
                    idx === pickerIndex ? "bg-accent-soft text-fg" : "hover:bg-surface-2"
                  }`}
                >
                  <code className="shrink-0 rounded-tag bg-elevated px-1.5 py-0.5 font-mono text-[11.5px] text-accent">
                    /{item.atalho}
                  </code>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium text-fg">
                      {item.titulo}
                      {item.departamentoNome && (
                        <span className="ml-1.5 font-normal text-fg-faint">· {item.departamentoNome}</span>
                      )}
                    </span>
                    <span className="block truncate text-[12px] text-fg-faint">{item.texto}</span>
                  </span>
                </button>
              ))}
            {activeTrigger?.type === "mention" &&
              mentionMatches.map((p, idx) => (
                <button
                  key={p.id}
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    applyMention(p);
                  }}
                  className={`flex w-full items-center gap-2 rounded-[7px] px-2.5 py-1.5 text-left text-[13px] max-[860px]:min-h-10 ${
                    idx === pickerIndex ? "bg-accent-soft text-fg" : "hover:bg-surface-2"
                  }`}
                >
                  <span className="font-medium text-fg">@{p.nome}</span>
                  <span className="ml-auto font-mono text-[11px] text-fg-faint">{p.id}</span>
                </button>
              ))}
            {activeTrigger?.type === "team_mention" &&
              teamMentionMatches.map((m, idx) => (
                <button
                  key={m.login}
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    applyTeamMention(m);
                  }}
                  className={`flex w-full items-center gap-2 rounded-[7px] px-2.5 py-1.5 text-left text-[13px] max-[860px]:min-h-10 ${
                    idx === pickerIndex ? "bg-warn-bg text-fg" : "hover:bg-surface-2"
                  }`}
                >
                  <span className="font-medium text-fg">{m.nome}</span>
                  <span className="ml-auto font-mono text-[11px] text-fg-faint">@{m.login}</span>
                </button>
              ))}
          </div>
        )}

        {rascunho?.(usar)}

        {/* Barra de Reply */}
        {replyTo && (
          <div className="mx-2.5 mt-2.5 flex items-center justify-between gap-2 rounded-control border border-line bg-surface-2 px-3 py-2 text-[12.5px]">
            <div className="min-w-0 flex-1 border-l-2 border-accent pl-2.5">
              <span className="block font-semibold text-fg">Respondendo a {replyTo.senderName}</span>
              <span className="block truncate text-fg-dim">{replyTo.text || "[mídia]"}</span>
            </div>
            <button
              type="button"
              onClick={onCancelReply}
              aria-label="Cancelar resposta"
              className="grid h-6 w-6 shrink-0 place-items-center rounded-[6px] text-fg-faint hover:bg-elevated hover:text-fg max-[860px]:h-10 max-[860px]:w-10"
            >
              <Icone nome="x" tamanho={13} />
            </button>
          </div>
        )}

        {/* Bandeja de anexos pendentes */}
        {pending.length > 0 && (
          <div className="mx-2.5 mt-2.5 flex flex-col gap-2">
            {pending.map((item, idx) => (
              <div
                key={item.id}
                className="pop-in flex items-center gap-2.5 rounded-control border border-line bg-surface-2 p-2"
              >
                {item.kind === "image" && item.url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={item.url} alt="" className="h-11 w-11 shrink-0 rounded object-cover" />
                ) : item.kind === "video" && item.url ? (
                  <video src={item.url} className="h-11 w-11 shrink-0 rounded object-cover" muted />
                ) : (
                  <span className="grid h-11 w-11 shrink-0 place-items-center rounded bg-elevated text-fg-dim">
                    <Icone nome="doc" tamanho={18} />
                  </span>
                )}
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="truncate text-[12px] font-medium text-fg">{item.file.name}</div>
                  {item.kind !== "audio" && <input
                    type="text"
                    value={item.caption}
                    readOnly={sending}
                    onChange={(e) => updatePendingCaption(item.id, e.target.value)}
                    placeholder={idx === 0 && pending.length === 1 ? "Legenda opcional (ou use o campo abaixo)…" : "Legenda opcional…"}
                    className="w-full rounded-[6px] border border-line bg-surface px-2 py-1 text-[12px] text-fg placeholder:text-fg-faint focus:border-accent focus:outline-none"
                  />}
                </div>
                <button
                  type="button"
                  onClick={() => removePending(item.id)}
                  disabled={sending}
                  aria-label={`Remover ${item.file.name}`}
                  className="grid h-7 w-7 shrink-0 place-items-center rounded-[6px] text-fg-faint hover:bg-elevated hover:text-danger max-[860px]:h-10 max-[860px]:w-10"
                >
                  <Icone nome="x" tamanho={13} />
                </button>
              </div>
            ))}
          </div>
        )}

        {/* Barra de gravação/preview de áudio */}
        {recState !== "idle" && (
          <div className="mx-2.5 mt-2.5 flex flex-wrap items-center gap-2 rounded-control border border-line bg-surface-2 px-3 py-2">
            {recState === "recording" ? (
              <>
                <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-danger" />
                <span className="font-mono text-[13px] font-medium text-fg">Gravando {formatTimer(recSeconds)}</span>
                <span className="flex-1" />
                <Button type="button" variant="ghost" size="sm" onClick={cancelRecording}>
                  Cancelar
                </Button>
                <Button type="button" size="sm" onClick={stopRecording}>
                  Parar
                </Button>
              </>
            ) : (
              <>
                {recUrl && (
                  // biome-ignore lint/a11y/useMediaCaption: áudio gravado pelo operador
                  <audio controls src={recUrl} className="h-8 max-w-full flex-1" />
                )}
                <Button type="button" variant="ghost" size="sm" onClick={cancelRecording} disabled={sending}>
                  Descartar
                </Button>
                <Button type="button" size="sm" onClick={() => void sendAudio()} loading={sending}>
                  Enviar áudio
                </Button>
              </>
            )}
          </div>
        )}

        {reserva && !modoNota ? (
          <div role="alert" className="mx-3.5 mt-2.5 flex flex-wrap items-center gap-2 text-[12.5px] text-danger">
            <span>{reserva.error} {reservaSalva
              ? "Armazenamento local cheio. Há uma cópia de recuperação neste navegador."
              : "Não foi possível salvar. Copie o texto ou guarde o arquivo antes de recarregar."}</span>
            <Button type="button" size="sm" variant="subtle" disabled={sending || semDestino} onClick={() => void submit()}>
              Tentar novamente
            </Button>
            <button type="button" disabled={sending} onClick={() => {
              if (reserva.file) removePending(reserva.id);
              else limparReserva();
              if (reservaUsaCampo) concluirRascunho(reserva.text);
            }}>
              Descartar
            </button>
          </div>
        ) : text && armazenamento !== "local" && (
          <p role="status" className="mx-3.5 mt-2.5 text-[12.5px] text-warn">
            {armazenamento === "aba" ? "Armazenamento local cheio. Rascunho salvo só nesta aba." : "Não foi possível salvar o rascunho. Copie antes de sair."}
          </p>
        )}
        {error && (
          <p role="alert" className="mx-3.5 mt-2.5 text-[12.5px] text-danger">
            {error}
          </p>
        )}

        <label className="sr-only" htmlFor={`resposta-${slug}`}>
          {modoNota ? `Nota privada (só a equipe) sobre ${nome}` : `Mensagem para ${nome}`}
        </label>
        <textarea
          id={`resposta-${slug}`}
          ref={taRef}
          value={text}
          onChange={(e) => {
            editarTexto(e.target.value);
            setCursorPos(e.target.selectionStart ?? e.target.value.length);
          }}
          onSelect={(e) => setCursorPos(e.currentTarget.selectionStart ?? text.length)}
          onPaste={onPaste}
          onKeyDown={(e) => {
if (dropdownItemsCount > 0) {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setPickerIndex((i) => (i + 1) % dropdownItemsCount);
                return;
              }
              if (e.key === "ArrowUp") {
                e.preventDefault();
                setPickerIndex((i) => (i - 1 + dropdownItemsCount) % dropdownItemsCount);
                return;
              }
              if ((e.key === "Enter" || e.key === "Tab") && !e.nativeEvent.isComposing) {
                e.preventDefault();
                if (activeTrigger?.type === "slash" && precoBusca !== null && precoMatches[pickerIndex]) {
                  applyPreco(precoMatches[pickerIndex]!);
                } else if (activeTrigger?.type === "slash" && slashMatches[pickerIndex]) {
                  applySlash(slashMatches[pickerIndex]!);
                } else if (activeTrigger?.type === "mention" && mentionMatches[pickerIndex]) {
                  applyMention(mentionMatches[pickerIndex]!);
                } else if (activeTrigger?.type === "team_mention" && teamMentionMatches[pickerIndex]) {
                  applyTeamMention(teamMentionMatches[pickerIndex]!);
                }
                return;
              }
            }
if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && !ehPonteiroGrosso()) {
              e.preventDefault();
              void submit();
            }
          }}
          rows={1}
          placeholder={
            modoNota
              ? estreito
                ? "Nota privada… (@ marca colega)"
                : "Escrever nota privada para a equipe… (use @ para mencionar um colega)"
              : semDestino
                ? "Ainda não há mensagem nesta conversa para responder"
                : estreito
                  ? "Responder… (/ respostas, /preco)"
                  : "Responder… (digite / para respostas, /preco para preços)"
          }
{...atributosDoCampo({ sending, semDestino: !modoNota && semDestino })}
          className="block max-h-40 min-h-[46px] w-full resize-none bg-transparent px-3.5 pb-1 pt-3 text-[14px] leading-[1.5] text-fg outline-none placeholder:text-fg-mute disabled:opacity-60 max-[860px]:min-h-[40px] max-[860px]:px-3 max-[860px]:pb-0.5 max-[860px]:pt-2 max-[860px]:text-[16px] max-[860px]:leading-[1.35]"
        />

        <div className="relative flex items-center gap-0.5 px-2 pb-2 pt-1 max-[860px]:px-1.5 max-[860px]:pb-1.5 max-[860px]:pt-0.5">
          {!modoNota && (
            <>
              <input
                ref={fileRef}
                type="file"
                multiple
                className="hidden"
                onChange={(e) => {
                  if (e.target.files?.length) enqueueFiles(e.target.files);
                  e.target.value = "";
                }}
              />
              <IconButton
                size="sm"
                title="Anexar arquivos"
                aria-label="Anexar arquivos"
                onClick={() => fileRef.current?.click()}
                disabled={semDestino || sending}
                className="max-[860px]:h-10 max-[860px]:w-10"
              >
                <Icone nome="clip" />
              </IconButton>

              <IconButton
                size="sm"
                title="Inserir emoji"
                aria-label="Inserir emoji"
                aria-expanded={emojiOpen}
                onClick={() => {
                  setIaMenuOpen(false);
                  setEmojiOpen((v) => !v);
                }}
                disabled={semDestino || sending}
                className="max-[860px]:h-10 max-[860px]:w-10"
              >
                <Icone nome="smile" />
              </IconButton>

              {(onPedirResumo || onPedirRascunho) && (
                <div ref={iaMenuRef} className="relative">
                  <IconButton
                    size="sm"
                    title="Ações de IA (Resumir / Responder com IA)"
                    aria-label="Ações de IA"
                    aria-haspopup="menu"
                    aria-expanded={iaMenuOpen}
                    active={iaMenuOpen}
                    onClick={() => {
                      setEmojiOpen(false);
                      setIaMenuOpen((v) => !v);
                    }}
                    className="max-[860px]:h-10 max-[860px]:w-10"
                  >
                    <Icone nome="spark" />
                  </IconButton>
                  {iaMenuOpen && (
                    <div
                      role="menu"
                      aria-label="Ações de IA"
                      className="pop-in absolute bottom-full left-0 z-30 mb-1.5 w-56 rounded-[10px] border border-line bg-surface p-1.5 [box-shadow:var(--float)]"
                    >
                      {onPedirResumo && (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setIaMenuOpen(false);
                            onPedirResumo();
                          }}
                          className="flex w-full items-start gap-2.5 rounded-[7px] px-2.5 py-2 text-left text-[13px] text-fg transition-colors hover:bg-surface-2 max-[860px]:min-h-10"
                        >
                          <Icone nome="doc" tamanho={15} className="mt-0.5 shrink-0 text-id-ia" />
                          <span className="min-w-0">
                            <span className="block font-medium leading-tight">Resumir</span>
                            <span className="mt-0.5 block text-[11.5px] text-fg-faint">Gera resumo e salva no histórico</span>
                          </span>
                        </button>
                      )}
                      {onPedirRascunho && (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setIaMenuOpen(false);
                            onPedirRascunho();
                          }}
                          className="flex w-full items-start gap-2.5 rounded-[7px] px-2.5 py-2 text-left text-[13px] text-fg transition-colors hover:bg-surface-2 max-[860px]:min-h-10"
                        >
                          <Icone nome="spark" tamanho={15} className="mt-0.5 shrink-0 text-id-ia" />
                          <span className="min-w-0">
                            <span className="block font-medium leading-tight">Responder com IA</span>
                            <span className="mt-0.5 block text-[11.5px] text-fg-faint">Sugere uma resposta para revisão</span>
                          </span>
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}

              {hasMic && recState === "idle" && (
                <IconButton
                  size="sm"
                  title="Gravar áudio"
                  aria-label="Gravar áudio"
                  onClick={() => void startRecording()}
                  disabled={semDestino || sending}
                  className="max-[860px]:h-10 max-[860px]:w-10"
                >
                  <Icone nome="mic" />
                </IconButton>
              )}
            </>
          )}

          {emojiOpen && !modoNota && (
            <div
              role="dialog"
              aria-label="Selecionar emoji"
              className="absolute bottom-full left-2 z-30 mb-1.5 grid w-[272px] grid-cols-8 gap-1 rounded-[10px] border border-line bg-surface p-2 [box-shadow:var(--float)]"
            >
              {EMOJIS.map((em) => (
                <button
                  key={em}
                  type="button"
                  onClick={() => insertEmoji(em)}
                  className="grid h-8 w-8 place-items-center rounded-[6px] text-[17px] hover:bg-elevated max-[860px]:h-10 max-[860px]:w-10"
                >
                  {em}
                </button>
              ))}
            </div>
          )}

          <span className="flex-1" />
          <span className="mr-2.5 text-[12px] text-fg-faint max-[860px]:hidden">Enter envia · ⇧ Enter quebra linha</span>
          <Button
            size="sm"
            variant={modoNota ? "atencao" : "primary"}
            onClick={() => void submit()}
            loading={sending}
            disabled={(!modoNota && semDestino) || (!text.trim() && (modoNota || pending.length === 0))}
            className="max-[860px]:h-10"
          >
            {!sending && <Icone nome={modoNota ? "lock" : "send"} tamanho={15} />}
            {sending
              ? modoNota
                ? "Salvando…"
                : "Enviando…"
              : modoNota
                ? "Salvar nota"
                : pending.length > 1
                  ? `Enviar (${pending.length})`
                  : "Enviar"}
          </Button>
        </div>
      </div>
    </div>
  );
}
