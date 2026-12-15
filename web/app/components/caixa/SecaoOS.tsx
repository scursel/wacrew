"use client";

import { useEffect, useState } from "react";
import { Button, Icone, Select, Textarea, cn } from "@/app/components/ui";
import { ETAPAS_OFICINA, ROTULO_ETAPA_OFICINA, type EtapaOficina } from "@/lib/kanban";

interface ContextoOS {
  estado: {
    etapa?: EtapaOficina;
    previsaoEm?: string;
    veiculoId?: string;
  } | null;
  atrasada: boolean;
  destinoJid: string | null;
  avisoSugerido: string | null;
}

const ETAPAS_COM_PREVISAO: EtapaOficina[] = ["em-servico", "aguardando-peca"];

/**
 * Serviço (OS-lite, Feature 5): etapa do carro com aviso ao cliente em
 * 1 clique. A etapa é ato deliberado de quem clica; o aviso abre em prévia
 * editável e só sai ao confirmar — pela rota de envio do papel (dono
 * /api/send, equipe /api/atendimento/enviar), que aplica a revisão de estilo
 * e os bloqueios do canal. Inserir no composer é o caminho alternativo.
 */
export function SecaoOS({
  slug,
  dono,
  onDraft,
  onSalvo,
  veiculos = [],
}: {
  slug: string;
  dono: boolean;
  onDraft?: (texto: string) => void;
  onSalvo?: () => void;
  veiculos?: Array<{ id: string; modelo: string; marca?: string }>;
}) {
  const rotaOS = dono ? "/api/os" : "/api/atendimento/os";
  const rotaAgendamento = dono ? "/api/agendamentos" : "/api/atendimento/agendamentos";
  const [ctx, setCtx] = useState<ContextoOS | null>(null);
  const [etapaSel, setEtapaSel] = useState<EtapaOficina | "">("");
  const [previsao, setPrevisao] = useState("");
  const [avisoEnviado, setAvisoEnviado] = useState(false);
  const [avisoAberto, setAvisoAberto] = useState(false);
  const [avisoTexto, setAvisoTexto] = useState("");
  const [destinoJid, setDestinoJid] = useState<string | null>(null);
  const [agendando, setAgendando] = useState(false);
  const [servicoTxt, setServicoTxt] = useState("");
  const [inicioTxt, setInicioTxt] = useState("");
  const [veiculoSel, setVeiculoSel] = useState("");
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState("");
  const [carregando, setCarregando] = useState(true);
  const [erroCarga, setErroCarga] = useState(false);

  async function carregar() {
    setCarregando(true);
    setErroCarga(false);
    try {
      const r = await fetch(`${rotaOS}?chave=${encodeURIComponent(slug)}&slug=${encodeURIComponent(slug)}`);
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const j = (await r.json()) as ContextoOS;
      setCtx(j);
      setDestinoJid(j.destinoJid ?? null);
      setEtapaSel(j.estado?.etapa ?? "");
      if (j.estado?.previsaoEm) {
        const d = new Date(Date.parse(j.estado.previsaoEm) - 3 * 60 * 60 * 1000);
        setPrevisao(Number.isNaN(d.getTime()) ? "" : d.toISOString().slice(0, 16));
      } else {
        setPrevisao("");
      }
      setAvisoTexto(j.avisoSugerido ?? "");
    } catch {
      // Falha nunca silenciosa: sem o aviso, a seção parecia vazia e a etapa, inexistente.
      setErroCarga(true);
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => {
    void carregar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug, dono]);

  async function definirEtapa(etapa: EtapaOficina) {
    const anterior = etapaSel;
    setEtapaSel(etapa);
    setAvisoEnviado(false);
    setSalvando(true);
    setErro("");
    try {
      const corpo: Record<string, unknown> = { chave: slug, slug, etapa };
      if (ETAPAS_COM_PREVISAO.includes(etapa) && previsao) {
        corpo.previsaoEm = new Date(`${previsao}:00-03:00`).toISOString();
      }
      const r = await fetch(rotaOS, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(corpo),
      });
      const j = (await r.json()) as ContextoOS & { error?: string };
      if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
      setCtx(j);
      setDestinoJid(j.destinoJid);
      setAvisoTexto(j.avisoSugerido ?? "");
      setAvisoAberto(true);
      onSalvo?.();
    } catch (e) {
      setEtapaSel(anterior);
      setErro(e instanceof Error ? e.message : "não salvou a etapa");
    } finally {
      setSalvando(false);
    }
  }

  async function limparEtapa() {
    const etapaAnterior = etapaSel;
    const previsaoAnterior = previsao;
    setEtapaSel("");
    setPrevisao("");
    setAvisoEnviado(false);
    setAvisoAberto(false);
    setSalvando(true);
    setErro("");
    try {
      const r = await fetch(rotaOS, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ chave: slug, slug, etapa: null }),
      });
      const j = (await r.json()) as ContextoOS & { error?: string };
      if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
      setCtx(j);
      setDestinoJid(j.destinoJid);
      setEtapaSel(j.estado?.etapa ?? "");
      setPrevisao("");
      setAvisoTexto(j.avisoSugerido ?? "");
      onSalvo?.();
    } catch (e) {
      setEtapaSel(etapaAnterior);
      setPrevisao(previsaoAnterior);
      setErro(e instanceof Error ? e.message : "não removeu a etapa");
    } finally {
      setSalvando(false);
    }
  }

  async function enviarAviso() {
    const texto = avisoTexto.trim();
    if (!texto) return;
    setAvisoEnviado(false);
    setSalvando(true);
    setErro("");
    try {
      if (dono && !destinoJid) throw new Error("Não foi possível identificar o destino desta conversa.");
      // Envio manual do painel. O modo humanizado só confirma a entrada na fila da IA.
      const r = await fetch(dono ? "/api/send" : "/api/atendimento/enviar", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(dono ? { jid: destinoJid, slug, text: texto, humano: false } : { slug, texto }),
      });
      const j = (await r.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
      if (r.status !== 200 || j?.ok !== true) {
        throw new Error(j?.error ?? "Envio não confirmado. Confira a conversa antes de tentar novamente.");
      }
      setAvisoEnviado(true);
      setAvisoAberto(false);
      onSalvo?.();
    } catch (e) {
      setErro(e instanceof Error ? e.message : "não enviou o aviso");
    } finally {
      setSalvando(false);
    }
  }

  async function agendar() {
    const servico = servicoTxt.trim();
    if (!servico || !inicioTxt) {
      setErro("Informe o serviço e a data/hora do agendamento.");
      return;
    }
    setAvisoEnviado(false);
    setSalvando(true);
    setErro("");
    try {
      const r = await fetch(rotaAgendamento, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          chave: slug,
          slug,
          servico,
          inicio: new Date(`${inicioTxt}:00-03:00`).toISOString(),
          ...(veiculoSel ? { veiculoId: veiculoSel } : {}),
        }),
      });
      const j = (await r.json().catch(() => ({}))) as {
        confirmacaoTexto?: string;
        destinoJid?: string | null;
        error?: string;
      };
      if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
      setAvisoTexto(j.confirmacaoTexto ?? "");
      setDestinoJid(j.destinoJid ?? null);
      setAvisoAberto(true);
      setAgendando(false);
      onSalvo?.();
    } catch (e) {
      setErro(e instanceof Error ? e.message : "não agendou");
    } finally {
      setSalvando(false);
    }
  }

  const etapaAtual = ctx?.estado?.etapa;
  const mostraPrevisao = etapaSel === "em-servico" || etapaSel === "aguardando-peca";

  return (
    <div className="flex flex-col gap-2.5 px-4 py-3">
      {carregando && <p className="text-[12.5px] text-fg-faint">Carregando o serviço…</p>}
      {erroCarga && !carregando && (
        <div className="flex flex-wrap items-center gap-2">
          <p role="alert" className="text-[12.5px] text-danger">
            Não foi possível carregar o serviço desta conversa.
          </p>
          <Button variant="subtle" size="sm" onClick={() => void carregar()}>
            Tentar de novo
          </Button>
        </div>
      )}
      {/* Stepper (desktop) */}
      <div className="hidden flex-wrap gap-1 sm:flex" role="group" aria-label="Etapa do serviço">
        {ETAPAS_OFICINA.map((etapa) => {
          const marcada = etapaSel === etapa;
          return (
            <button
              key={etapa}
              type="button"
              disabled={salvando || carregando}
              onClick={() => void (marcada ? limparEtapa() : definirEtapa(etapa))}
              aria-pressed={marcada}
              title={marcada ? `Remover marcação (${ROTULO_ETAPA_OFICINA[etapa]})` : undefined}
              className={cn(
                "inline-flex min-h-[32px] items-center gap-1 rounded-full border px-2.5 text-[12px] font-medium transition-colors max-[860px]:min-h-10",
                marcada
                  ? "border-accent bg-accent-soft text-accent"
                  : "border-line-2 text-fg-dim hover:border-accent hover:text-fg",
              )}
            >
              {ROTULO_ETAPA_OFICINA[etapa]}
              {marcada && <Icone nome="x" tamanho={11} />}
            </button>
          );
        })}
      </div>
      {/* Select (mobile) */}
      <Select
        className="sm:hidden"
        value={etapaSel}
        aria-label="Etapa do serviço"
        disabled={salvando || carregando}
        onChange={(e) => {
          const v = e.target.value as EtapaOficina | "";
          if (v) void definirEtapa(v);
          else if (etapaSel || etapaAtual) void limparEtapa();
        }}
      >
        <option value="">Sem serviço aberto</option>
        {ETAPAS_OFICINA.map((etapa) => (
          <option key={etapa} value={etapa}>
            {ROTULO_ETAPA_OFICINA[etapa]}
          </option>
        ))}
      </Select>

      {mostraPrevisao && (
        <label className="flex items-center gap-2 text-[12.5px] text-fg-dim">
          Previsão
          <input
            type="datetime-local"
            value={previsao}
            onChange={(e) => setPrevisao(e.target.value)}
            className="min-h-[40px] rounded-control border border-line bg-surface px-2 text-[13px] text-fg outline-none focus-visible:outline-2 focus-visible:outline-accent"
          />
        </label>
      )}

      {ctx?.atrasada && (
        <p className="text-[12.5px] font-medium text-danger">
          Previsão vencida{ctx.estado?.previsaoEm ? ` (${new Date(ctx.estado.previsaoEm).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })})` : ""} — cliente esperando.
        </p>
      )}
      {!etapaAtual && !ctx?.atrasada && (
        <p className="text-[12.5px] text-fg-dim">Toque numa etapa para abrir o serviço deste carro.</p>
      )}

      {etapaAtual && (
        <div className="flex flex-wrap items-center gap-1.5">
          <Button variant="subtle" size="sm" loading={salvando} onClick={() => {
            setAvisoEnviado(false);
            setAvisoAberto((v) => !v);
          }}>
            Avisar cliente
          </Button>
          <Button variant="ghost" size="sm" loading={salvando} onClick={() => void limparEtapa()}>
            Remover marcação
          </Button>
        </div>
      )}

      <div>
        <Button variant="ghost" size="sm" loading={salvando} onClick={() => setAgendando((v) => !v)}>
          Agendar serviço
        </Button>
      </div>
      {agendando && (
        <div className="flex flex-col gap-2 rounded-control border border-line bg-surface-2 p-2.5">
          <label className="flex flex-col gap-1 text-[12px] text-fg-dim">
            Serviço
            <input
              type="text"
              value={servicoTxt}
              onChange={(e) => setServicoTxt(e.target.value)}
              placeholder="Ex.: revisão, alinhamento"
              className="min-h-[40px] rounded-control border border-line bg-surface px-2.5 text-[13px] text-fg outline-none focus-visible:outline-2 focus-visible:outline-accent"
            />
          </label>
          <label className="flex flex-col gap-1 text-[12px] text-fg-dim">
            Data e hora
            <input
              type="datetime-local"
              value={inicioTxt}
              onChange={(e) => setInicioTxt(e.target.value)}
              className="min-h-[40px] rounded-control border border-line bg-surface px-2 text-[13px] text-fg outline-none focus-visible:outline-2 focus-visible:outline-accent"
            />
          </label>
          {veiculos.length > 0 && (
            <label className="flex flex-col gap-1 text-[12px] text-fg-dim">
              Veículo
              <Select value={veiculoSel} onChange={(e) => setVeiculoSel(e.target.value)}>
                <option value="">Escolher depois</option>
                {veiculos.map((v) => (
                  <option key={v.id} value={v.id}>
                    {[v.marca, v.modelo].filter(Boolean).join(" ")}
                  </option>
                ))}
              </Select>
            </label>
          )}
          <div className="flex gap-1.5">
            <Button variant="subtle" size="sm" loading={salvando} onClick={() => void agendar()}>
              Agendar e revisar confirmação
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setAgendando(false)}>
              Voltar
            </Button>
          </div>
        </div>
      )}

      {avisoAberto && (
        <div className="flex flex-col gap-2 rounded-control border border-line bg-surface-2 p-2.5">
          <label className="text-[12px] text-fg-dim" htmlFor={`aviso-os-${slug}`}>
            Aviso ao cliente — edite se precisar
          </label>
          <Textarea
            id={`aviso-os-${slug}`}
            value={avisoTexto}
            onChange={(e) => setAvisoTexto(e.target.value)}
            rows={3}
          />
          <div className="flex flex-wrap gap-1.5">
            <Button variant="subtle" size="sm" loading={salvando} disabled={!avisoTexto.trim()} onClick={() => void enviarAviso()}>
              Enviar agora
            </Button>
            {onDraft && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  onDraft(avisoTexto.trim());
                  setAvisoAberto(false);
                }}
              >
                Inserir no composer
              </Button>
            )}
            <Button variant="ghost" size="sm" onClick={() => setAvisoAberto(false)}>
              Fechar
            </Button>
          </div>
        </div>
      )}
      {avisoEnviado && <p role="status" className="text-[12px] text-ok">Aviso enviado.</p>}
      {erro && (
        <p role="alert" className="text-[12px] text-danger">
          {erro}
        </p>
      )}
    </div>
  );
}
