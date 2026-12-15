"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Badge, Button, Select } from "@/app/components/ui";
import type { JobPainel } from "@/lib/jobs";
import {
  MOTIVOS_RECUSA_COMUNS,
  podeTransicionar,
  type OrcamentoRegistro,
  type StatusOrcamento,
} from "@/lib/orcamento-status";

const MESES = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
const OFFSET_BRT_MS = 3 * 60 * 60 * 1000;

/** "12 nov" no fuso de Brasília. */
function diaCurto(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(Date.parse(iso) - OFFSET_BRT_MS);
  return Number.isNaN(d.getTime()) ? "" : `${d.getUTCDate()} ${MESES[d.getUTCMonth()]}`;
}

interface Estado {
  total: number;
  ultimo: string | null;
  manual: boolean;
  registro?: OrcamentoRegistro | null;
  deteccaoSemRegistro?: boolean;
  clienteRespondeuAposEnvio?: boolean;
  followups?: JobPainel[];
}

const ROTULO_STATUS: Record<StatusOrcamento, string> = {
  enviado: "Enviado",
  aprovado: "Aprovado",
  recusado: "Recusado",
  sem_retorno: "Sem retorno",
};

const COR_STATUS: Record<StatusOrcamento, "neutral" | "ok" | "danger" | "warn"> = {
  enviado: "neutral",
  aprovado: "ok",
  recusado: "danger",
  sem_retorno: "warn",
};

function valorBRL(centavos?: number): string {
  if (centavos === undefined) return "";
  return (centavos / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

/**
 * Orçamentos do chat: botão de marcar/desmarcar + status estruturado com
 * follow-ups aprováveis (Feature 4). Na tabela (compacto) vem com os números
 * do servidor; no painel da conversa busca sozinho. `rotaBase` troca dono
 * (/api/orcamentos) por equipe (/api/atendimento/orcamentos).
 */
export function BotaoOrcamento({
  slug,
  total,
  ultimo,
  compacto = false,
  aoMudar,
  rotaBase = "/api/orcamentos",
}: {
  slug: string;
  total?: number;
  ultimo?: string | null;
  compacto?: boolean;
  aoMudar?: () => void;
  rotaBase?: string;
}) {
  const router = useRouter();
  const [estado, setEstado] = useState<Estado | null>(
    total === undefined ? null : { total, ultimo: ultimo ?? null, manual: false },
  );
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState("");
  const [erroCarga, setErroCarga] = useState(false);
  const [tentativa, setTentativa] = useState(0);
  const [recusando, setRecusando] = useState(false);
  const [motivoComum, setMotivoComum] = useState<string>("preço");
  const [motivoLivre, setMotivoLivre] = useState("");

  useEffect(() => {
    if (total !== undefined) {
      setEstado((e) => ({ total, ultimo: ultimo ?? null, manual: e?.manual ?? false }));
      return;
    }
    let vivo = true;
    setErroCarga(false);
    fetch(`${rotaBase}?slug=${encodeURIComponent(slug)}&chave=${encodeURIComponent(slug)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j: Estado | null) => {
        if (!vivo) return;
        // Sem isto, falha de carga deixava "Carregando…" para sempre, sem explicação.
        if (j) setEstado(j);
        else setErroCarga(true);
      })
      .catch(() => {
        if (vivo) setErroCarga(true);
      });
    return () => {
      vivo = false;
    };
  }, [slug, total, ultimo, rotaBase, tentativa]);

  async function postar(corpo: Record<string, unknown>): Promise<Estado> {
    const r = await fetch(rotaBase, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ slug, chave: slug, ...corpo }),
    });
    const j = (await r.json()) as Estado & { error?: string };
    if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
    return j;
  }

  async function executar(fn: () => Promise<Estado>) {
    setSalvando(true);
    setErro("");
    try {
      const j = await fn();
      setEstado(j);
      setRecusando(false);
      aoMudar?.();
      router.refresh();
    } catch (e) {
      setErro(e instanceof Error ? e.message : "não salvou");
    } finally {
      setSalvando(false);
    }
  }

  const cargaOk = estado !== null && !erroCarga;
  const acoesBloqueadas = !cargaOk || salvando;

  const marcar = (marcado: boolean) => {
    if (acoesBloqueadas) return;
    void executar(() => postar({ marcado }));
  };
  const registrar = () => {
    if (acoesBloqueadas) return;
    void executar(() => postar({ acao: "registrar" }));
  };
  const transicionar = (para: StatusOrcamento, motivo?: string) => {
    if (acoesBloqueadas) return;
    void executar(() => postar({ acao: "status", para, motivo, registroId: estado?.registro?.id }));
  };
  const decidirFollowup = (jobId: string, acao: "followup-aprovar" | "followup-dispensar") => {
    if (acoesBloqueadas) return;
    void executar(() => postar({ acao, jobId }));
  };

  const n = estado?.total ?? 0;
  const reg = estado?.registro ?? null;

  if (compacto) {
    if (n > 0) {
      return (
        <span className="font-mono tabular-nums text-fg" title={`Último orçamento em ${diaCurto(estado?.ultimo ?? null)}`}>
          {n}
          <span className="ml-1.5 text-fg-faint">{diaCurto(estado?.ultimo ?? null)}</span>
        </span>
      );
    }
    return (
      <Button
        variant="ghost"
        size="sm"
        className="-ml-2.5"
        loading={salvando}
        disabled={acoesBloqueadas && total === undefined}
        onClick={() => marcar(true)}
        title="Marcar que este chat recebeu orçamento"
      >
        + Orçamento
      </Button>
    );
  }

  const pendentes = (estado?.followups ?? []).filter(
    (j) => j.estado === "aguardando_aprovacao" || j.estado === "agendada",
  );
  const transicoes: StatusOrcamento[] = reg
    ? (["aprovado", "recusado", "sem_retorno"] as StatusOrcamento[]).filter((p) =>
        podeTransicionar(reg.status, p),
      )
    : [];

  return (
    <div className="flex flex-col gap-2 px-4 py-3">
      {estado === null && erroCarga ? (
        <div className="flex flex-wrap items-center gap-2">
          <p role="alert" className="text-[13px] text-danger">
            Não foi possível carregar os orçamentos desta conversa.
          </p>
          <Button variant="subtle" size="sm" onClick={() => setTentativa((t) => t + 1)}>
            Tentar de novo
          </Button>
        </div>
      ) : (
        <p className="text-[13px] text-fg-dim">
          {estado === null
            ? "Carregando…"
            : n > 0
              ? `${n} orçamento${n > 1 ? "s" : ""} enviado${n > 1 ? "s" : ""} · último em ${diaCurto(estado.ultimo)}`
              : "Nenhum orçamento enviado ainda."}
        </p>
      )}

      {estado?.deteccaoSemRegistro && (
        <div className="flex flex-wrap items-center gap-2 rounded-control border border-line bg-surface-2 px-3 py-2">
          <span className="text-[12.5px] text-fg">
            Detectamos um orçamento enviado em {diaCurto(estado.ultimo)} — confirmar?
          </span>
          <Button variant="subtle" size="sm" loading={salvando} disabled={acoesBloqueadas} onClick={registrar}>
            Confirmar orçamento
          </Button>
        </div>
      )}

      {reg && (
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={COR_STATUS[reg.status]} dot>
              {ROTULO_STATUS[reg.status]}
            </Badge>
            {reg.totalCentavos !== undefined && (
              <span className="font-mono text-[13px] tabular-nums text-fg">{valorBRL(reg.totalCentavos)}</span>
            )}
            <span className="text-[12px] text-fg-faint">em {diaCurto(reg.criadoEm)}</span>
          </div>
          {reg.motivoRecusa && (
            <p className="text-[12.5px] text-fg-dim">Motivo da recusa: {reg.motivoRecusa}</p>
          )}
          {estado?.clienteRespondeuAposEnvio && reg.status === "enviado" && (
            <p className="rounded-control border border-line bg-surface-2 px-3 py-2 text-[12.5px] text-fg">
              O cliente respondeu depois do envio. Marcar como aprovado?
            </p>
          )}
          {transicoes.length > 0 && !recusando && (
            <div className="flex flex-wrap gap-1.5">
              {transicoes
                .filter((p) => p !== "recusado")
                .map((p) => (
                  <Button
                    key={p}
                    variant={p === "aprovado" ? "subtle" : "ghost"}
                    size="sm"
                    loading={salvando}
                    disabled={acoesBloqueadas}
                    onClick={() => void transicionar(p)}
                  >
                    Marcar {ROTULO_STATUS[p].toLowerCase()}
                  </Button>
                ))}
              {transicoes.includes("recusado") && (
                <Button variant="ghost" size="sm" loading={salvando} disabled={acoesBloqueadas} onClick={() => setRecusando(true)}>
                  Recusar…
                </Button>
              )}
            </div>
          )}
          {recusando && (
            <div className="flex flex-col gap-2 rounded-control border border-line bg-surface-2 p-2.5">
              <label className="text-[12px] text-fg-dim" htmlFor={`motivo-${slug}`}>
                Motivo da recusa
              </label>
              <Select
                id={`motivo-${slug}`}
                value={motivoComum}
                onChange={(e) => setMotivoComum(e.target.value)}
              >
                {MOTIVOS_RECUSA_COMUNS.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </Select>
              {motivoComum === "outro" && (
                <input
                  type="text"
                  value={motivoLivre}
                  onChange={(e) => setMotivoLivre(e.target.value)}
                  placeholder="Qual motivo?"
                  className="min-h-[40px] rounded-control border border-line bg-surface px-2.5 text-[13px] text-fg outline-none focus-visible:outline-2 focus-visible:outline-accent"
                />
              )}
              <div className="flex gap-1.5">
                <Button
                  variant="subtle"
                  size="sm"
                  loading={salvando}
                  onClick={() =>
                    void transicionar(
                      "recusado",
                      motivoComum === "outro" ? motivoLivre.trim() || "outro" : motivoComum,
                    )
                  }
                >
                  Confirmar recusa
                </Button>
                <Button variant="ghost" size="sm" onClick={() => setRecusando(false)}>
                  Voltar
                </Button>
              </div>
            </div>
          )}
          {pendentes.map((j) => (
            <div
              key={j.id}
              className="flex flex-col gap-1.5 rounded-control border border-line bg-surface-2 px-3 py-2"
            >
              <p className="text-[12.5px] text-fg">
                <span className="font-medium">
                  {j.payload?.etapa === "h48" ? "Segundo lembrete" : "Lembrete do orçamento"}
                  {j.estado === "aguardando_aprovacao" ? " — aguardando aprovação" : ""}:
                </span>{" "}
                {j.texto}
              </p>
              {j.estado === "aguardando_aprovacao" && (
                <div className="flex gap-1.5">
                  <Button variant="subtle" size="sm" loading={salvando} onClick={() => void decidirFollowup(j.id, "followup-aprovar")}>
                    Aprovar e enviar
                  </Button>
                  <Button variant="ghost" size="sm" loading={salvando} onClick={() => void decidirFollowup(j.id, "followup-dispensar")}>
                    Dispensar
                  </Button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {!reg && (
        <div>
          {n > 0 ? (
            <Button
              variant="ghost"
              size="sm"
              className="-ml-2.5"
              loading={salvando}
              disabled={acoesBloqueadas}
              onClick={() => marcar(false)}
            >
              Desmarcar orçamento
            </Button>
          ) : (
            <Button variant="subtle" size="sm" loading={salvando} disabled={acoesBloqueadas} onClick={() => marcar(true)}>
              Orçamento enviado
            </Button>
          )}
        </div>
      )}
      {erro && <p className="text-[12px] text-danger">{erro}</p>}
    </div>
  );
}
