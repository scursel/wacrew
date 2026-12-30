"use client";

import QRCode from "qrcode";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { mensagemDe, pedirJson } from "@/app/components/pedirJson";
import { haQuanto } from "@/app/components/tempo";
import { Aviso, Badge, BotaoConfirmar, Button, Card, Icone, Input, Segmentado } from "@/app/components/ui";
import type { CollectorStatus } from "@/lib/config";
import { motivoDegradado } from "@/lib/status-saude";
import { ANCORA_CARD, type AoResumir, type Resumo } from "./secoes";

type Conn = CollectorStatus["connection"];

/** Estado de quem ainda não falou com o coletor: sem QR, sem grupos, offline. */
const SEM_COLETOR = { connection: "offline", qr: null, pairingCode: null, watchedCount: 0, updatedAt: null } as CollectorStatus;

/** Selo do cabeçalho, estado curto da navegação e tom de cada estado. */
const ESTADOS: Record<Conn, { selo: string; curto: string; badge: "ok" | "accent" | "danger" | "neutral"; tom?: Resumo["tom"] }> = {
  open: { selo: "Conectado", curto: "conectado", badge: "ok", tom: "ok" },
  connecting: { selo: "Conectando", curto: "conectando", badge: "accent", tom: "accent" },
  qr: { selo: "Aguardando o QR", curto: "QR", badge: "accent", tom: "accent" },
  close: { selo: "Desconectado", curto: "desconectado", badge: "danger", tom: "danger" },
  logged_out: { selo: "Sessão encerrada", curto: "sessão caiu", badge: "danger", tom: "danger" },
  unknown: { selo: "Sem estado", curto: "sem estado", badge: "neutral" },
  offline: { selo: "WhatsApp offline", curto: "offline", badge: "danger", tom: "danger" },
};

function explicacao(conn: Conn, status: CollectorStatus | null): ReactNode {
  switch (conn) {
    case "open": {
      const n = status?.watchedCount ?? 0;
      return (
        <>
          WhatsApp Web conectado e acompanhando <span className="font-mono tabular-nums text-fg">{n}</span>{" "}
          {n === 1 ? "grupo" : "grupos"} além das conversas diretas.
        </>
      );
    }
    case "connecting":
      return "Conectando ao WhatsApp… Se demorar mais de alguns segundos, clique em Reconectar agora ou gere um novo QR.";
    case "close":
      return "A conexão com o WhatsApp Web caiu. Tentamos reconectar sozinhos; se demorar, use Reconectar agora abaixo.";
    case "logged_out":
      return "A sessão foi encerrada no celular. Um QR novo deve aparecer aqui em instantes — se não aparecer, clique em Gerar novo QR.";
    case "unknown":
      return "Ainda não sabemos o estado da conexão. Tente Reconectar agora.";
    case "offline":
      return "O serviço que recebe e envia as mensagens do WhatsApp está parado. Para voltar a funcionar, ele precisa ser reiniciado no servidor.";
    default:
      return null;
  }
}

/** Conexão do coletor com o WhatsApp: polling adaptativo, reconexão manual, troca de aparelho e QR. */
export function ConexaoCard({ aoResumir }: { aoResumir: AoResumir }) {
  const [status, setStatus] = useState<CollectorStatus | null>(null);
  /** Linhas ativas da instalação (multi-linha): com >1, abas por linha; com 1, nada muda. */
  const [linhasInstalacao, setLinhasInstalacao] = useState<Array<{ id: string; rotulo: string; padrao: boolean; ativa: boolean }>>([]);
  const [linhaSel, setLinhaSel] = useState<string | null>(null);

  useEffect(() => {
    let vivo = true;
    pedirJson<{ linhas: Array<{ id: string; rotulo: string; padrao: boolean; ativa: boolean }> }>("/api/linhas")
      .then((d) => {
        if (!vivo) return;
        const ativas = d.linhas.filter((l) => l.ativa);
        setLinhasInstalacao(ativas);
        setLinhaSel(ativas.find((l) => l.padrao)?.id ?? ativas[0]?.id ?? null);
      })
      .catch(() => {
        /* sem a lista, segue na linha padrão como hoje */
      });
    return () => {
      vivo = false;
    };
  }, []);

  useEffect(() => {
    falhasRef.current = 0;
    setStatus(null);
  }, [linhaSel]);
  const [reconectando, setReconectando] = useState(false);
  const [aviso, setAviso] = useState<{ tom: "ok" | "erro"; texto: string } | null>(null);
  const statusRef = useRef(status);
  statusRef.current = status;
  const timersRef = useRef<ReturnType<typeof setTimeout>[]>([]);

  const limparTimers = useCallback(() => {
    for (const id of timersRef.current) clearTimeout(id);
    timersRef.current = [];
  }, []);

  const marcarTimer = useCallback((id: ReturnType<typeof setTimeout>) => {
    timersRef.current.push(id);
  }, []);

  // Falhas seguidas de leitura viram "offline". Antes, o badge congelava no último "open" (verde).
  const falhasRef = useRef(0);
  const falhou = useCallback(() => {
    falhasRef.current += 1;
    setStatus((atual) => {
      if (!atual) return SEM_COLETOR;
      if (falhasRef.current < 2) return atual;
      return atual.connection === "offline" ? atual : { ...atual, connection: "offline" };
    });
  }, []);

  const lerStatus = useCallback(async () => {
    try {
      const res = await fetch(linhaSel ? `/api/status?linha=${encodeURIComponent(linhaSel)}` : "/api/status", { cache: "no-store" });
      if (!res.ok) {
        falhou();
        return;
      }
      const dados = (await res.json()) as CollectorStatus;
      falhasRef.current = 0;
      setStatus(dados);
      statusRef.current = dados;
    } catch {
      falhou();
    }
  }, [falhou, linhaSel]);

  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const intervaloPara = (conn: Conn | undefined) => {
      if (conn === "open") return 15_000;
      if (conn === "qr" || conn === "connecting" || conn === "close" || conn === "logged_out") return 2_500;
      return 2_500;
    };

    const agendar = () => {
      clearTimeout(timer);
      if (!alive) return;
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      const ms = intervaloPara(statusRef.current?.connection);
      timer = setTimeout(() => {
        void lerStatus().then(() => {
          if (alive) agendar();
        });
      }, ms);
    };

    const aoVisibilidade = () => {
      if (document.visibilityState === "visible") {
        void lerStatus().then(() => {
          if (alive) agendar();
        });
      } else {
        clearTimeout(timer);
      }
    };

    void lerStatus().then(() => {
      if (alive) agendar();
    });
    document.addEventListener("visibilitychange", aoVisibilidade);
    return () => {
      alive = false;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", aoVisibilidade);
      limparTimers();
    };
  }, [lerStatus, limparTimers]);

  const carregando = status === null;
  const conn: Conn | "carregando" = carregando ? "carregando" : (status.connection ?? "offline");
  const degradado = conn === "open" ? motivoDegradado(status) : null;
  const estado =
    conn === "carregando"
      ? { selo: "Carregando…", curto: "…", badge: "neutral" as const, tom: undefined as Resumo["tom"] }
      : degradado
        ? { selo: degradado, curto: degradado.toLowerCase(), badge: "accent" as const, tom: "accent" as Resumo["tom"] }
        : ESTADOS[conn];
  const precisaReconectar =
    Boolean(degradado) || conn === "close" || conn === "logged_out" || conn === "unknown" || conn === "connecting";

  useEffect(() => {
    if (carregando) {
      aoResumir("conexao", { texto: "…" });
      return;
    }
    aoResumir("conexao", { texto: estado.curto, tom: estado.tom });
  }, [aoResumir, carregando, estado]);

  // Limpa aviso de sucesso quando a conexão estabiliza em open/qr.
  useEffect(() => {
    if (conn === "open" || conn === "qr") setAviso(null);
  }, [conn]);

  async function acionarConexao(acao: "reconectar" | "novo_qr") {
    setReconectando(true);
    setAviso(null);
    try {
      await pedirJson<{ ok: boolean }>("/api/whatsapp/conexao", { corpo: { acao, ...(linhaSel ? { linha: linhaSel } : {}) } });
      setAviso({
        tom: "ok",
        texto:
          acao === "reconectar"
            ? "Reconexão iniciada. Aguarde alguns segundos para o status atualizar."
            : "Sessão encerrada. Um novo QR code vai aparecer abaixo em instantes.",
      });
      marcarTimer(setTimeout(() => void lerStatus(), 1200));
    } catch (e) {
      setAviso({ tom: "erro", texto: mensagemDe(e) });
    } finally {
      setReconectando(false);
    }
  }

  return (
    <Card
      id="conexao"
      largura="inteiro"
      className={ANCORA_CARD}
      titulo="Conexão com o WhatsApp"
      icone={<Icone nome="phone" />}
      acoes={
        <Badge variant={estado.badge} dot={conn !== "carregando"}>
          {estado.selo}
        </Badge>
      }
      rodape={
        <div className="flex w-full flex-wrap items-center justify-between gap-3">
          <span className="text-[12.5px] text-fg-faint">
            {carregando
              ? "Verificando o WhatsApp…"
              : status?.lastInboundAt
                ? `Última mensagem recebida ${haQuanto(status.lastInboundAt)}${status.updatedAt ? ` · atualizado ${haQuanto(status.updatedAt)}` : ""}`
                : status?.updatedAt
                  ? `Atualizado ${haQuanto(status.updatedAt)}`
                  : "Verificando o WhatsApp…"}
          </span>
          {!carregando && conn !== "offline" && (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant={precisaReconectar ? "primary" : "subtle"}
                loading={reconectando}
                onClick={() => void acionarConexao("reconectar")}
              >
                <Icone nome="refresh" tamanho={14} />
                Reconectar agora
              </Button>
              <BotaoConfirmar
                variante="ghost"
                pergunta="Encerrar esta sessão e gerar um QR novo?"
                confirmar="Gerar novo QR"
                disabled={reconectando}
                aoConfirmar={() => acionarConexao("novo_qr")}
              >
                {conn === "open" ? "Trocar aparelho / novo QR…" : "Gerar novo QR…"}
              </BotaoConfirmar>
            </div>
          )}
        </div>
      }
    >
      <div className="space-y-4">
        {linhasInstalacao.length > 1 && linhaSel && (
          <Segmentado
            rotulo="Linha"
            valor={linhaSel}
            aoMudar={(v) => setLinhaSel(v)}
            className="flex-wrap max-[860px]:[&>button]:min-h-10"
            opcoes={linhasInstalacao.map((l) => ({ valor: l.id, rotulo: l.rotulo }))}
          />
        )}
        {aviso && (
          <Aviso tom={aviso.tom === "ok" ? "info" : "erro"} aoFechar={() => setAviso(null)}>
            {aviso.texto}
          </Aviso>
        )}

        {carregando ? (
          <p className="text-[13.5px] leading-relaxed text-fg-dim">Carregando estado da conexão…</p>
        ) : conn === "qr" && (status?.qr || status?.pairingCode) ? (
          <Pareamento qr={status!.qr ?? ""} pairingCode={status!.pairingCode ?? null} linha={linhasInstalacao.length > 1 ? linhaSel : null} />
        ) : conn === "qr" ? (
          <p className="text-[13.5px] leading-relaxed text-fg-dim">Preparando QR code…</p>
        ) : (
          <div className="space-y-2">
            <p className="text-[13.5px] leading-relaxed text-fg-dim">{explicacao(conn as Conn, status)}</p>
            {conn === "open" && (
              <p className="text-[12.5px] leading-relaxed text-fg-faint">
                Se o WhatsApp Web cair ou parar de receber mensagens, use <strong className="font-medium text-fg-dim">Reconectar agora</strong> abaixo. Para reconectar com outro celular ou re-parear do zero, clique em{" "}
                <strong className="font-medium text-fg-dim">Trocar aparelho / novo QR…</strong>.
              </p>
            )}
          </div>
        )}
      </div>
    </Card>
  );
}

type ModoPareamento = "qr" | "numero";

const PASSOS_QR = [
  "No celular, abra o WhatsApp.",
  "Toque em Aparelhos conectados › Conectar um aparelho.",
  "Aponte a câmera para este código.",
];

const PASSOS_NUMERO = [
  "No celular, abra o WhatsApp.",
  "Toque em Aparelhos conectados › Conectar um aparelho › Conectar com número de telefone.",
  "Digite o código de 8 caracteres abaixo no celular.",
];

function formatarCodigoPareamento(code: string): string {
  const limpo = code.replace(/[^a-zA-Z0-9]/g, "");
  return limpo.length === 8 ? `${limpo.slice(0, 4)}-${limpo.slice(4)}` : code;
}

function Pareamento({ qr, pairingCode, linha }: { qr: string; pairingCode: string | null; linha?: string | null }) {
  const [modo, setModo] = useState<ModoPareamento>("qr");
  const [src, setSrc] = useState<string | null>(null);
  const [numero, setNumero] = useState("");
  const [codigoGerado, setCodigoGerado] = useState<string | null>(null);
  const [gerando, setGerando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [copiado, setCopiado] = useState(false);

  const codigoVisivel = codigoGerado ?? pairingCode;

  useEffect(() => {
    if (!qr) {
      setSrc(null);
      return;
    }
    QRCode.toDataURL(qr, { width: 232, margin: 2 })
      .then(setSrc)
      .catch(() => setSrc(null));
  }, [qr]);

  async function gerarCodigo(e: React.FormEvent) {
    e.preventDefault();
    const digits = numero.replace(/\D/g, "");
    if (!digits) {
      setErro("Informe o número com DDI (ex.: 5511999999999).");
      return;
    }
    setGerando(true);
    setErro(null);
    setCopiado(false);
    try {
      const res = await fetch("/api/pair-code", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ number: digits, ...(linha ? { linha } : {}) }),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; code?: string; error?: string };
      if (!res.ok || !data.ok || !data.code) {
        setErro(data.error ?? "Não foi possível gerar o código.");
        return;
      }
      setCodigoGerado(data.code);
    } catch {
      setErro("Falha de comunicação com o painel.");
    } finally {
      setGerando(false);
    }
  }

  async function copiarCodigo() {
    if (!codigoVisivel) return;
    try {
      await navigator.clipboard.writeText(codigoVisivel);
      setCopiado(true);
      setTimeout(() => setCopiado(false), 2000);
    } catch {
      /* clipboard bloqueado pelo navegador */
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <Segmentado
        rotulo="Modo de pareamento"
        valor={modo}
        aoMudar={setModo}
        opcoes={[
          { valor: "qr", rotulo: "QR code" },
          { valor: "numero", rotulo: "Conectar com número" },
        ]}
      />

      {modo === "qr" ? (
        <div className="flex flex-wrap items-start gap-x-8 gap-y-5">
          <div className="grid h-[232px] w-[232px] shrink-0 place-items-center overflow-hidden rounded-card border border-line bg-surface-2">
            {src ? (
              // biome-ignore lint/performance/noImgElement: data URL local, next/image não cabe
              <img src={src} alt="QR code para conectar o WhatsApp" width={232} height={232} />
            ) : (
              <span className="text-[12.5px] text-fg-faint">Gerando o QR…</span>
            )}
          </div>
          <div className="min-w-[220px] flex-1">
            <ol className="flex flex-col gap-3">
              {PASSOS_QR.map((passo, i) => (
                <li key={passo} className="flex items-start gap-3 text-[13.5px] text-fg">
                  <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-elevated font-mono text-[12px] text-fg-dim">
                    {i + 1}
                  </span>
                  <span className="pt-0.5">{passo}</span>
                </li>
              ))}
            </ol>
            <p className="mt-4 max-w-[52ch] text-[12.5px] leading-relaxed text-fg-faint">
              Use o celular do número que este painel atende. O código se renova sozinho; deixe esta tela aberta até aparecer
              Conectado.
            </p>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-start gap-x-8 gap-y-5">
          <div className="min-w-[260px] max-w-sm flex-1 space-y-4">
            <form onSubmit={(e) => void gerarCodigo(e)} className="flex flex-col gap-2.5">
              <label htmlFor="pair-number-input" className="text-[12.5px] font-medium text-fg-dim">
                Número do WhatsApp com DDI
              </label>
              <div className="flex items-center gap-2">
                <Input
                  id="pair-number-input"
                  value={numero}
                  onChange={(e) => {
                    setNumero(e.target.value);
                    setErro(null);
                  }}
                  placeholder="5511999999999"
                  inputMode="tel"
                  autoComplete="off"
                  className="font-mono"
                />
                <Button type="submit" size="sm" loading={gerando}>
                  Gerar código
                </Button>
              </div>
              {erro && <p className="text-[12.5px] text-danger">{erro}</p>}
            </form>

            {codigoVisivel && (
              <div className="flex items-center justify-between gap-3 rounded-card border border-line bg-surface-2 px-4 py-3">
                <span className="font-mono text-xl font-semibold tracking-[0.14em] text-fg">
                  {formatarCodigoPareamento(codigoVisivel)}
                </span>
                <Button type="button" variant="subtle" size="sm" onClick={() => void copiarCodigo()}>
                  {copiado ? "Copiado" : "Copiar"}
                </Button>
              </div>
            )}
          </div>

          <div className="min-w-[220px] flex-1">
            <ol className="flex flex-col gap-3">
              {PASSOS_NUMERO.map((passo, i) => (
                <li key={passo} className="flex items-start gap-3 text-[13.5px] text-fg">
                  <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-elevated font-mono text-[12px] text-fg-dim">
                    {i + 1}
                  </span>
                  <span className="pt-0.5">{passo}</span>
                </li>
              ))}
            </ol>
            <p className="mt-4 max-w-[52ch] text-[12.5px] leading-relaxed text-fg-faint">
              Use o mesmo número do celular que vai atender este painel. Deixe esta tela aberta até aparecer Conectado.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
