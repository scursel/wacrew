"use client";

import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { type MidiaResumo, type PainelCliente as Dados, quandoCurto } from "@/lib/caixa";
import { instanteLongo } from "@/lib/formatar-data";
import { ContextoCard, EtiquetasDoCliente } from "../ContextoCard";
import { CardPassagem } from "./CardPassagem";
import { CardPedirAvaliacao } from "./CardPedirAvaliacao";
import { BotaoOrcamento } from "../BotaoOrcamento";
import { SecaoOS } from "./SecaoOS";
import { ResumoConversa } from "../ResumoConversa";
import { EstadoNotas, NotesPanel, useNotas } from "../NotesPanel";
import { useRotas } from "../RotasPainel";
import type { ContatoCrm } from "@/lib/contatos-crm";
import { formatarPlaca, medidaPneuPareceValida, normalizarPlaca, placaValida } from "@/lib/placa";
import { veiculoPrincipal, veiculosEfetivos, type Veiculo } from "@/lib/veiculos";
import { Avatar, Button, Field, IconButton, Input, Pares, Textarea, Toggle, cn, Icone } from "../ui";
import { invalidarLeituras, lerJsonCompartilhado } from "./leitura-compartilhada";
import { payloadFichaContato, payloadVeiculosContato } from "@/lib/robustez-painel";

type IdSecao = "veiculo" | "resumo" | "contato" | "servico" | "orcamento" | "etiquetas" | "pessoas" | "notas" | "copiloto" | "midia";

const CHAVE_SECOES = "wac-painel-secoes";
// Ordem de atendimento: o que abre por padrão é cliente/veículo, serviço
// atual, etiquetas e notas; resumos, ficha, copiloto e mídia nascem recolhidos.
const ABERTAS_PADRAO: Record<IdSecao, boolean> = {
  veiculo: true,
  resumo: false,
  contato: false,
  servico: true,
  orcamento: true,
  etiquetas: true,
  pessoas: true,
  notas: true,
  copiloto: false,
  midia: false,
};
const PESSOAS_VISIVEIS = 6;

function Secao({
  id,
  titulo,
  fim,
  aberta,
  onAlternar,
  manterMontado = false,
  children,
}: {
  id: IdSecao;
  titulo: string;
  fim?: ReactNode;
  aberta: boolean;
  onAlternar: (id: IdSecao) => void;
  /** Mantém o conteúdo montado (só escondido) para um gatilho externo não se perder. */
  manterMontado?: boolean;
  children: ReactNode;
}) {
  return (
    <section data-secao={id} className="border-b border-line">
      <button
        type="button"
        aria-expanded={aberta}
        onClick={() => onAlternar(id)}
        className="flex h-11 w-full items-center gap-1.5 px-5 text-left text-[12.5px] font-semibold text-fg-dim transition-colors hover:text-fg"
      >
        <Icone nome="chev-d" tamanho={14} className={cn("text-fg-faint transition-transform motion-reduce:transition-none", !aberta && "-rotate-90")} />
        {titulo}
        {fim !== undefined && <span className="ml-auto font-normal text-fg-faint">{fim}</span>}
      </button>
      {(aberta || manterMontado) && (
        <div className="px-5 pb-5" hidden={!aberta}>
          {children}
        </div>
      )}
    </section>
  );
}

const ROTULO_MIDIA: Record<string, string> = {
  audio: "áudio",
  video: "vídeo",
  gif: "gif",
  sticker: "figurinha",
  image: "imagem",
};

function Miniatura({ m }: { m: MidiaResumo }) {
  const rotas = useRotas();
  const [falhou, setFalhou] = useState(false);
  const src = rotas.midia(m.mediaPath);
  const ext = m.mediaPath.split(".").pop()?.toLowerCase();
  const rotulo = m.tipo === "document" ? (ext && ext.length <= 4 ? ext : "doc") : (ROTULO_MIDIA[m.tipo] ?? m.tipo);
  return (
    <a
      href={src}
      target="_blank"
      rel="noreferrer"
      title={`${rotulo}, ${instanteLongo(m.timestamp)}`}
      className="relative grid aspect-square place-items-end justify-start overflow-hidden rounded-[6px] border border-line bg-elevated p-[5px] font-mono text-[10px] leading-none text-fg-faint transition-colors hover:border-line-2"
    >
      {m.tipo === "image" && !falhou && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt="" loading="lazy" onError={() => setFalhou(true)} className="absolute inset-0 h-full w-full object-cover" />
      )}
      <span className={cn("relative", m.tipo === "image" && !falhou && "sr-only")}>{rotulo}</span>
    </a>
  );
}

/**
 * Painel do cliente, à direita da conversa: quem é, pessoas, notas,
 * copiloto e mídia, em seções que recolhem. Abre e fecha com o botão do
 * cabeçalho; abaixo de 1360 px abre por cima da conversa. Na área da equipe
 * aparecem só as pessoas e a mídia.
 */
export function PainelCliente({
  dados,
  aberto,
  sobreposto,
  agora,
  onFechar,
  onDraft,
  onSalvo,
  pedidoResumo = 0,
  copilotoLiberado = false,
  eu,
}: {
  dados: Dados;
  /** Aberto ao lado da conversa (telas largas). */
  aberto: boolean;
  /** Aberto por cima da conversa (telas estreitas). */
  sobreposto: boolean;
  agora: number;
  onFechar: () => void;
  onDraft?: (texto: string) => void;
  /** Algo mudou no servidor (etiqueta, ficha): atualiza a fila e o painel. */
  onSalvo?: () => void;
  /** Muda quando o operador clica em "Resumir" no compositor: abre a seção e gera um novo resumo. */
  pedidoResumo?: number;
  /** Copiloto liberado para o atendente (quando dono é null). */
  copilotoLiberado?: boolean;
  /** Login de quem olha (para o card da passagem aparecer só para quem recebeu). */
  eu?: string;
}) {
  const dono = dados.dono;
  const ref = useRef<HTMLElement>(null);
  const [abertas, setAbertas] = useState(ABERTAS_PADRAO);
  const [copilotoAtivo, setCopilotoAtivo] = useState(Boolean(dono?.copiloto));
  const [salvandoCopiloto, setSalvandoCopiloto] = useState(false);
  const [erroCopiloto, setErroCopiloto] = useState<string | null>(null);
  useEffect(() => {
    setCopilotoAtivo(Boolean(dono?.copiloto));
  }, [dados.slug, dono?.copiloto]);

  async function alternarCopiloto(proximo: boolean) {
    const anterior = copilotoAtivo;
    setCopilotoAtivo(proximo);
    setSalvandoCopiloto(true);
    setErroCopiloto(null);
    try {
      const res = await fetch("/api/triage", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "copilot", slug: dados.slug, value: proximo }),
      });
      const d = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(d.error ?? "Não foi possível atualizar o copiloto. Tente de novo.");
      onSalvo?.();
      try {
        window.dispatchEvent(new Event("copiloto:mudou"));
      } catch {
        /* sem window */
      }
    } catch (e) {
      setCopilotoAtivo(anterior);
      setErroCopiloto(e instanceof Error && e.message ? e.message : "Não foi possível atualizar o copiloto. Tente de novo.");
    } finally {
      setSalvandoCopiloto(false);
    }
  }
  const [qtdResumos, setQtdResumos] = useState<number | null>(null);
  // Consumo do pedido de resumo no PAI: só com painel visível, uma vez por
  // incremento — inclusive o primeiro clique feito com o painel oculto.
  // Reabrir sem pedido novo não dispara de novo.
  const pedidoResumoConsumidoRef = useRef(0);
  const [gatilhoResumo, setGatilhoResumo] = useState(0);
  // Painel fechado não busca nada: as seções (e as notas) só montam quando ele abre (etapa 3).
  const visivel = aberto || sobreposto;
  const notas = useNotas(dados.slug, dono !== null && visivel);

  useEffect(() => {
    try {
      const salvas = JSON.parse(window.localStorage.getItem(CHAVE_SECOES) ?? "null") as Partial<Record<IdSecao, boolean>> | null;
      if (salvas) setAbertas((a) => ({ ...a, ...salvas }));
    } catch {
      /* sem armazenamento: seções no padrão */
    }
  }, []);

  const alternar = useCallback((id: IdSecao) => {
    setAbertas((a) => {
      const prox = { ...a, [id]: !a[id] };
      try {
        window.localStorage.setItem(CHAVE_SECOES, JSON.stringify(prox));
      } catch {
        /* vale só nesta aba */
      }
      return prox;
    });
  }, []);

  // O botão "Resumir" do compositor pediu um novo resumo: abre a seção de histórico e rola até ela.
  useEffect(() => {
    if (!pedidoResumo) return;
    setAbertas((a) => ({ ...a, resumo: true }));
    requestAnimationFrame(() => ref.current?.querySelector('[data-secao="resumo"]')?.scrollIntoView({ block: "start", behavior: "smooth" }));
  }, [pedidoResumo]);

  useEffect(() => {
    pedidoResumoConsumidoRef.current = 0;
    setGatilhoResumo(0);
  }, [dados.slug]);

  useEffect(() => {
    if (!visivel) {
      // Zera o gatilho já consumido ao fechar: remount do filho não re-dispara
      // com ref zerado e gatilhoResumo ainda em 1.
      setGatilhoResumo(0);
      return;
    }
    if (!dono) return;
    if (pedidoResumo <= pedidoResumoConsumidoRef.current) return;
    // Primeiro pedido simultâneo à abertura: consome e dispara uma vez.
    pedidoResumoConsumidoRef.current = pedidoResumo;
    setGatilhoResumo(pedidoResumo);
  }, [visivel, dono, pedidoResumo]);

  // Por cima da conversa: Esc e clique fora fecham.
  useEffect(() => {
    if (!sobreposto) return;
    const tecla = (e: KeyboardEvent) => {
      if (e.key === "Escape") onFechar();
    };
    const fora = (e: PointerEvent) => {
      const alvo = e.target as HTMLElement;
      if (ref.current?.contains(alvo) || alvo.closest("[data-alterna-painel]")) return;
      onFechar();
    };
    document.addEventListener("keydown", tecla);
    document.addEventListener("pointerdown", fora);
    return () => {
      document.removeEventListener("keydown", tecla);
      document.removeEventListener("pointerdown", fora);
    };
  }, [sobreposto, onFechar]);

  const pessoas = dados.pessoas.slice(0, PESSOAS_VISIVEIS);
  const outras = dados.pessoas.length - pessoas.length;

  useEffect(() => {
    if (!sobreposto) return;
    const anterior = document.activeElement as HTMLElement | null;
    ref.current?.focus();
    return () => {
      anterior?.focus?.();
    };
  }, [sobreposto]);

  return (
    <>
      {sobreposto && (
        <div
          aria-hidden
          onClick={onFechar}
          className="fixed inset-0 z-20 bg-black/40 min-[1361px]:hidden"
        />
      )}
      <aside
        ref={ref}
        tabIndex={sobreposto ? -1 : undefined}
        role={sobreposto ? "dialog" : undefined}
        aria-modal={sobreposto ? true : undefined}
        aria-label="Painel do cliente"
        className={cn(
          "w-[328px] shrink-0 flex-col overflow-y-auto border-l border-line bg-surface-2 outline-none",
          aberto ? "min-[1361px]:flex" : "min-[1361px]:hidden",
          sobreposto
            ? "max-[1360px]:fixed max-[1360px]:inset-y-0 max-[1360px]:right-0 max-[1360px]:z-30 max-[1360px]:flex max-[1360px]:w-[min(340px,92vw)] max-[1360px]:[box-shadow:var(--float)]"
            : "max-[1360px]:hidden",
        )}
      >
      {sobreposto && (
        <IconButton
          size="sm"
          title="Fechar o painel do cliente"
          aria-label="Fechar o painel do cliente"
          onClick={onFechar}
          className="absolute right-3 top-3 z-[1] min-[1361px]:hidden max-[860px]:h-10 max-[860px]:w-10"
        >
          <Icone nome="x" />
        </IconButton>
      )}

      {visivel && (
        <>
      <ContextoCard dados={dados} />

      <CardPassagem slug={dados.slug} eu={eu} />

      <CardPedirAvaliacao slug={dados.slug} aoMudar={onSalvo} />
      <Secao
        id="veiculo"
        titulo="Veículo"
        fim={
          veiculoPrincipal(dados.veiculos) ? (
            <span className="min-w-0 truncate font-mono text-[11.5px]">
              {[
                veiculoPrincipal(dados.veiculos)?.placaNormalizada
                  ? formatarPlaca(veiculoPrincipal(dados.veiculos)!.placaNormalizada)
                  : "",
                veiculoPrincipal(dados.veiculos)?.modelo ?? "",
              ]
                .filter(Boolean)
                .join(" · ")}
            </span>
          ) : undefined
        }
        aberta={abertas.veiculo}
        onAlternar={alternar}
      >
        <SecaoVeiculos slug={dados.slug} nome={dados.nome} ehDono={dono !== null} iniciais={dados.veiculos} aoMudar={onSalvo} />
      </Secao>

      <Secao id="servico" titulo="Serviço atual" aberta={abertas.servico} onAlternar={alternar}>
        <SecaoOS key={dados.slug} slug={dados.slug} dono={Boolean(dono)} onDraft={onDraft} onSalvo={onSalvo} veiculos={dados.veiculos} />
      </Secao>

      <Secao id="orcamento" titulo="Orçamento" aberta={abertas.orcamento} onAlternar={alternar}>
        <BotaoOrcamento
          slug={dados.slug}
          aoMudar={onSalvo}
          rotaBase={dono ? "/api/orcamentos" : "/api/atendimento/orcamentos"}
        />
      </Secao>

      <Secao id="etiquetas" titulo="Etiquetas" aberta={abertas.etiquetas} onAlternar={alternar}>
        <EtiquetasDoCliente
          slug={dados.slug}
          etiquetasIniciais={dono?.etiquetas ?? []}
          conhecidasIniciais={dono?.conhecidas ?? []}
          onEtiquetas={onSalvo}
        />
      </Secao>

      {dono && (
        <Secao id="notas" titulo="Notas" fim={<EstadoNotas notas={notas} />} aberta={abertas.notas} onAlternar={alternar}>
          <NotesPanel notas={notas} nome={dados.nome} />
        </Secao>
      )}

      <Secao
        id="pessoas"
        titulo="Pessoas"
        fim={<span className="font-mono tabular-nums">{dados.pessoas.length}</span>}
        aberta={abertas.pessoas}
        onAlternar={alternar}
      >
        {pessoas.length === 0 ? (
          <p className="text-[13px] text-fg-faint">Ninguém do outro lado escreveu ainda.</p>
        ) : (
          <ul className="flex flex-col gap-2.5">
            {pessoas.map((p) => (
              <li
                key={p.id}
                className="flex items-center gap-2 text-[13px]"
                title={`${p.mensagens} ${p.mensagens === 1 ? "mensagem" : "mensagens"}, a última ${quandoCurto(p.ultimaEm, agora)}`}
              >
                <Avatar nome={p.nome} tipo="dm" tamanho="xs" />
                <span className="min-w-0 flex-1 truncate text-fg">{p.nome}</span>
                {dono && p.papel === "team" && <span className="text-[12px] text-fg-faint">time</span>}
                <span className="font-mono text-[12px] tabular-nums text-fg-faint">{p.mensagens}</span>
              </li>
            ))}
          </ul>
        )}
        {outras > 0 && (
          <p className="mt-2.5 text-[12.5px] text-fg-faint">
            e mais <span className="font-mono tabular-nums">{outras}</span> {outras === 1 ? "pessoa" : "pessoas"}
          </p>
        )}
        {dono && (
          <>
            <Pares
              className="mt-4"
              itens={[
                { rotulo: "Envio da IA", valor: dono.autonomo ? "autônomo" : "com confirmação" },
              ]}
            />
            <div className="mt-3 flex items-center justify-between gap-2 text-[13px]">
              <span className="text-fg-soft">Copiloto IA nesta conversa</span>
              <Toggle
                checked={copilotoAtivo}
                onChange={(v: boolean) => void alternarCopiloto(v)}
                disabled={salvandoCopiloto}
                aria-label="Ativar Copiloto IA nesta conversa"
              />
            </div>
            {erroCopiloto && (
              <p role="alert" className="mt-1.5 text-[12px] text-danger">
                {erroCopiloto}
              </p>
            )}
          </>
        )}
      </Secao>

      {dono && (
        <Secao id="contato" titulo="Ficha CRM" aberta={abertas.contato} onAlternar={alternar}>
          <FichaCrm slug={dados.slug} nome={dados.nome} />
        </Secao>
      )}

      {dono && (
        <Secao
          id="resumo"
          titulo="Histórico de resumos"
          fim={qtdResumos !== null && qtdResumos > 0 ? <span className="font-mono tabular-nums">{qtdResumos}</span> : undefined}
          aberta={abertas.resumo}
          onAlternar={alternar}
          manterMontado
        >
          <ResumoConversa slug={dados.slug} gatilhoGerar={gatilhoResumo} onQuantidade={setQtdResumos} />
        </Secao>
      )}

      {!dono && copilotoLiberado && (
        <Secao id="copiloto" titulo="Copiloto IA" aberta={abertas.copiloto} onAlternar={alternar}>
          <CopilotoAtendente slug={dados.slug} onDraft={onDraft} />
        </Secao>
      )}

      <Secao
        id="midia"
        titulo="Mídia e arquivos"
        fim={<span className="font-mono tabular-nums">{dados.midia.total}</span>}
        aberta={abertas.midia}
        onAlternar={alternar}
      >
        {dados.midia.total === 0 ? (
          <p className="text-[13px] text-fg-faint">Nenhuma foto, áudio ou arquivo nesta conversa.</p>
        ) : (
          <>
            <div className="grid grid-cols-3 gap-1.5">
              {dados.midia.recentes.map((m) => (
                <Miniatura key={m.id} m={m} />
              ))}
            </div>
            {dados.midia.total > dados.midia.recentes.length && (
              <p className="mt-2.5 text-[12.5px] text-fg-faint">
                As <span className="font-mono tabular-nums">{dados.midia.recentes.length}</span> mais recentes de{" "}
                <span className="font-mono tabular-nums">{dados.midia.total}</span>.
              </p>
            )}
          </>
        )}
      </Secao>
        </>
      )}
    </aside>
    </>
  );
}

function CopilotoAtendente({ slug, onDraft }: { slug: string; onDraft?: (texto: string) => void }) {
  const [pronto, setPronto] = useState<boolean | null>(null);
  const [gerando, setGerando] = useState(false);
  const [saida, setSaida] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  // Troca de conversa ou saída da tela cancela a resposta em curso: ela não pode cair na conversa nova.
  const ctrlRef = useRef<AbortController | null>(null);
  useEffect(() => () => ctrlRef.current?.abort(), [slug]);

  useEffect(() => {
    let alive = true;
    fetch("/api/atendimento/copiloto", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : { ready: false }))
      .then((d: { ready?: boolean }) => {
        if (alive) setPronto(Boolean(d.ready));
      })
      .catch(() => {
        if (alive) setPronto(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  async function rodar(action: "resumir" | "rascunhar") {
    if (gerando) return;
    const ctrl = new AbortController();
    ctrlRef.current = ctrl;
    setGerando(true);
    setErro(null);
    setSaida("");
    try {
      const res = await fetch("/api/atendimento/copiloto", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ slug, action, messages: [] }),
        signal: ctrl.signal,
      });
      if (!res.ok || !res.body) {
        const d = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(d.error === "copilot_disabled" ? "Copiloto desligado nesta conversa." : d.error ?? "Erro no copiloto.");
      }
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = "";
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        const parts = buf.split("\n\n");
        buf = parts.pop() ?? "";
        for (const p of parts) {
          const line = p.split("\n").find((l) => l.startsWith("data: "));
          if (!line) continue;
          const raw = line.slice(6).trim();
          if (raw === "[DONE]") break;
          try {
            const j = JSON.parse(raw) as { text?: string; error?: string };
            if (j.error) throw new Error(j.error);
            if (j.text) setSaida((s) => s + j.text);
          } catch (e) {
            if (e instanceof Error && e.message) setErro(e.message);
          }
        }
      }
    } catch (e) {
      if (ctrl.signal.aborted) return;
      setErro(e instanceof Error ? e.message : "Falha ao chamar o copiloto");
    } finally {
      if (ctrlRef.current === ctrl) setGerando(false);
    }
  }

  if (pronto === false) {
    return <p className="text-[12.5px] text-fg-faint">Provedor de IA indisponível no momento.</p>;
  }

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap gap-1.5">
        <Button size="sm" variant="subtle" disabled={gerando} onClick={() => void rodar("resumir")}>
          Resumir
        </Button>
        <Button size="sm" variant="subtle" disabled={gerando} onClick={() => void rodar("rascunhar")}>
          Rascunhar resposta
        </Button>
      </div>
      {erro && <p className="text-[12px] text-danger">{erro}</p>}
      {saida && (
        <div className="rounded-control border border-line bg-surface p-2.5 text-[12.5px] leading-relaxed text-fg whitespace-pre-wrap">
          {saida}
          {onDraft && (
            <div className="mt-2 flex justify-end border-t border-line pt-2">
              <Button size="sm" variant="subtle" onClick={() => onDraft(saida)}>
                → Composer
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

const BRL_KM = new Intl.NumberFormat("pt-BR");

function dataCurtaVeiculo(iso: string | undefined): string {
  if (!iso || !/^\d{4}-\d{2}-\d{2}/.test(iso)) return "";
  return `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
}

function servicoTexto(s: { data?: string; km?: number } | undefined): string {
  if (!s) return "";
  return [
    s.data ? dataCurtaVeiculo(s.data) : "",
    s.km ? `${BRL_KM.format(s.km)} km` : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

type FormVeiculo = {
  placa: string;
  marca: string;
  modelo: string;
  ano: string;
  motor: string;
  medidaPneu: string;
  kmAtual: string;
  kmEm: string;
  oleoData: string;
  oleoKm: string;
  revisaoData: string;
  revisaoKm: string;
  proximoServico: string;
  proximoData: string;
  proximoKm: string;
  principal: boolean;
};

const FORM_VAZIO: FormVeiculo = {
  placa: "",
  marca: "",
  modelo: "",
  ano: "",
  motor: "",
  medidaPneu: "",
  kmAtual: "",
  kmEm: "",
  oleoData: "",
  oleoKm: "",
  revisaoData: "",
  revisaoKm: "",
  proximoServico: "",
  proximoData: "",
  proximoKm: "",
  principal: false,
};

function formDeVeiculo(v: Veiculo): FormVeiculo {
  return {
    placa: v.placaNormalizada ? formatarPlaca(v.placaNormalizada) : "",
    marca: v.marca ?? "",
    modelo: v.modelo,
    ano: v.ano ? String(v.ano) : "",
    motor: v.motor ?? "",
    medidaPneu: v.medidaPneu ?? "",
    kmAtual: v.kmAtual ? String(v.kmAtual) : "",
    kmEm: v.kmEm?.slice(0, 10) ?? "",
    oleoData: v.ultimoOleo?.data?.slice(0, 10) ?? "",
    oleoKm: v.ultimoOleo?.km ? String(v.ultimoOleo.km) : "",
    revisaoData: v.ultimaRevisao?.data?.slice(0, 10) ?? "",
    revisaoKm: v.ultimaRevisao?.km ? String(v.ultimaRevisao.km) : "",
    proximoServico: v.proximo?.servico ?? "",
    proximoData: v.proximo?.data?.slice(0, 10) ?? "",
    proximoKm: v.proximo?.km ? String(v.proximo.km) : "",
    principal: v.principal === true,
  };
}

function numeroForm(s: string): number | undefined {
  const n = Number(s.replace(/[^\d]/g, ""));
  return s.trim() && Number.isFinite(n) && n > 0 ? n : undefined;
}

function veiculoDeForm(f: FormVeiculo, base: Veiculo | null): Veiculo {
  const servico = (data: string, km: string) => {
    const d = data || undefined;
    const k = numeroForm(km);
    return d || k !== undefined ? { ...(d ? { data: d } : {}), ...(k !== undefined ? { km: k } : {}) } : undefined;
  };
  return {
    id: base?.id ?? "",
    placaNormalizada: normalizarPlaca(f.placa),
    marca: f.marca.trim() || undefined,
    modelo: f.modelo.trim(),
    ano: numeroForm(f.ano),
    motor: f.motor.trim() || undefined,
    kmAtual: numeroForm(f.kmAtual),
    kmEm: f.kmEm || undefined,
    medidaPneu: f.medidaPneu.trim() || undefined,
    ultimoOleo: servico(f.oleoData, f.oleoKm),
    ultimaRevisao: servico(f.revisaoData, f.revisaoKm),
    proximo: f.proximoServico.trim()
      ? {
          servico: f.proximoServico.trim(),
          ...(f.proximoData ? { data: f.proximoData } : {}),
          ...(numeroForm(f.proximoKm) !== undefined ? { km: numeroForm(f.proximoKm) } : {}),
        }
      : undefined,
    principal: f.principal,
    legadoTexto: base?.legadoTexto,
    atualizadoEm: base?.atualizadoEm ?? "",
  };
}

/**
 * Ficha do(s) veículo(s) do cliente — visível e editável pelos dois papéis:
 * o dono salva pela ficha CRM, a equipe pela rota dela (só veículos).
 * Erro de placa/save aparece na tela; nada falha em silêncio.
 */
function SecaoVeiculos({
  slug,
  nome,
  ehDono,
  iniciais,
  aoMudar,
}: {
  slug: string;
  nome: string;
  ehDono: boolean;
  iniciais: Veiculo[];
  aoMudar?: () => void;
}) {
  const [veiculos, setVeiculos] = useState<Veiculo[]>(iniciais);
  const [contatoDono, setContatoDono] = useState<ContatoCrm | null>(null);
  const [contatoPronto, setContatoPronto] = useState(false);
  const [editando, setEditando] = useState<number | "novo" | null>(null);
  const [form, setForm] = useState<FormVeiculo>(FORM_VAZIO);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [confirmandoRemocao, setConfirmandoRemocao] = useState<string | null>(null);

  useEffect(() => {
    setVeiculos(iniciais);
  }, [slug, iniciais]);

  useEffect(() => {
    setContatoPronto(false);
    setContatoDono(null);
  }, [slug, ehDono]);

  useEffect(() => {
    if (!ehDono) {
      setContatoPronto(true);
      return;
    }
    let alive = true;
    lerJsonCompartilhado<{ contato?: ContatoCrm | null }>(`/api/contatos-crm?id=${encodeURIComponent(slug)}`)
      .then((d) => {
        if (!d) throw new Error("ficha indisponível");
        return d;
      })
      .then((d) => {
        if (!alive) return;
        setContatoPronto(true);
        if (!d?.contato) return;
        setContatoDono(d.contato);
        setVeiculos(veiculosEfetivos(d.contato));
      })
      .catch(() => {
        if (alive) setErro("Não foi possível carregar os veículos deste cliente.");
      });
    return () => {
      alive = false;
    };
  }, [ehDono, slug]);

  const campo = (chave: keyof FormVeiculo) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm((f) => ({ ...f, [chave]: e.target.value }));

  function abrirNovo() {
    setErro(null);
    setConfirmandoRemocao(null);
    setForm({ ...FORM_VAZIO, principal: veiculos.length === 0 });
    setEditando("novo");
  }

  function abrirEdicao(index: number) {
    const v = veiculos[index];
    if (!v) return;
    setErro(null);
    setConfirmandoRemocao(null);
    setForm(formDeVeiculo(v));
    setEditando(index);
  }

  async function salvarLista(lista: Veiculo[]): Promise<boolean> {
    if (ehDono && !contatoPronto) {
      setErro("Não foi possível carregar os dados do cliente. Recarregue a conversa e tente de novo.");
      return false;
    }
    try {
      // Só os campos editados (veículos): nome/telefone do contato são preservados pelo servidor.
      const res = ehDono
        ? await fetch("/api/contatos-crm", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payloadVeiculosContato(slug, lista)),
          })
        : await fetch("/api/atendimento/veiculos", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ chave: slug, nome, veiculos: lista }),
          });
      const d = (await res.json().catch(() => ({}))) as {
        error?: string;
        contato?: ContatoCrm;
        veiculos?: Veiculo[];
      };
      if (!res.ok) throw new Error(d.error ?? "Não foi possível salvar o veículo. Tente de novo.");
      invalidarLeituras("/api/contatos-crm");
      if (ehDono && d.contato) {
        setContatoDono(d.contato);
        setVeiculos(veiculosEfetivos(d.contato));
      } else if (d.veiculos) {
        setVeiculos(d.veiculos);
      }
      aoMudar?.();
      return true;
    } catch (e) {
      setErro(e instanceof Error && e.message ? e.message : "Não foi possível salvar o veículo. Tente de novo.");
      return false;
    }
  }

  async function salvarForm(e: React.FormEvent) {
    e.preventDefault();
    if (salvando) return;
    if (!form.modelo.trim()) {
      setErro("Informe o modelo do veículo (ex.: Civic).");
      return;
    }
    if (form.placa.trim() && !placaValida(form.placa)) {
      setErro("Placa inválida — confere a placa (ex.: ABC1D23 ou ABC-1234).");
      return;
    }
    setSalvando(true);
    setErro(null);
    try {
      const base = editando === "novo" || editando === null ? null : (veiculos[editando] ?? null);
      const atualizado = veiculoDeForm(form, base);
      const listaBruta =
        editando === "novo" || editando === null
          ? [...veiculos, atualizado]
          : veiculos.map((v, i) => (i === editando ? atualizado : v));
      // Um principal só: se o salvo é principal, os demais perdem a marca (sanitizarVeiculos
      // no servidor preserva o primeiro marcado — aqui o usuário escolheu este).
      const lista = atualizado.principal
        ? listaBruta.map((v) => ({ ...v, principal: v.id === atualizado.id }))
        : listaBruta;
      if (await salvarLista(lista)) setEditando(null);
    } finally {
      setSalvando(false);
    }
  }

  async function remover(v: Veiculo) {
    setErro(null);
    setConfirmandoRemocao(null);
    if (!ehDono) {
      try {
        const res = await fetch(
          `/api/atendimento/veiculos?chave=${encodeURIComponent(slug)}&id=${encodeURIComponent(v.id)}`,
          { method: "DELETE" },
        );
        const d = (await res.json().catch(() => ({}))) as { error?: string; veiculos?: Veiculo[] };
        if (!res.ok) throw new Error(d.error ?? "Não foi possível remover o veículo. Tente de novo.");
        if (d.veiculos) setVeiculos(d.veiculos);
        aoMudar?.();
      } catch (e) {
        setErro(e instanceof Error && e.message ? e.message : "Não foi possível remover o veículo. Tente de novo.");
      }
      return;
    }
    await salvarLista(veiculos.filter((x) => x.id !== v.id));
  }

  const medidaEstranha = form.medidaPneu.trim() !== "" && !medidaPneuPareceValida(form.medidaPneu);

  return (
    <div className="space-y-3">
      {erro && (
        <p role="alert" className="text-[12.5px] leading-snug text-danger">
          {erro}
        </p>
      )}

      {veiculos.length === 0 && editando === null && (
        <p className="text-[13px] text-fg-faint">Nenhum veículo na ficha ainda.</p>
      )}

      {veiculos.map((v, i) => (
        <div key={v.id || i} className="rounded-card border border-line bg-surface-2 p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="font-mono text-[15px] font-semibold tracking-wide text-fg">
              {v.placaNormalizada ? formatarPlaca(v.placaNormalizada) : "Sem placa"}
            </span>
            {v.principal && (
              <span className="rounded-tag bg-elevated px-1.5 py-0.5 text-[11px] font-medium text-fg-dim">
                principal
              </span>
            )}
          </div>
          <p className="mt-0.5 text-[13px] font-medium text-fg">
            {[v.marca, v.modelo, v.ano ? String(v.ano) : ""].filter(Boolean).join(" ")}
          </p>
          <Pares
            className="mt-2"
            itens={[
              ...(v.motor ? [{ rotulo: "Motor", valor: v.motor }] : []),
              ...(v.medidaPneu ? [{ rotulo: "Pneu", valor: v.medidaPneu }] : []),
              ...(v.kmAtual ? [{ rotulo: "Km atual", valor: `${BRL_KM.format(v.kmAtual)} km` }] : []),
              ...(servicoTexto(v.ultimoOleo) ? [{ rotulo: "Último óleo", valor: servicoTexto(v.ultimoOleo) }] : []),
              ...(servicoTexto(v.ultimaRevisao) ? [{ rotulo: "Última revisão", valor: servicoTexto(v.ultimaRevisao) }] : []),
              ...(v.proximo?.servico
                ? [
                    {
                      rotulo: "Próximo",
                      valor: [
                        v.proximo.servico,
                        v.proximo.data ? `em ${dataCurtaVeiculo(v.proximo.data)}` : "",
                        v.proximo.km ? `aos ${BRL_KM.format(v.proximo.km)} km` : "",
                      ]
                        .filter(Boolean)
                        .join(" "),
                    },
                  ]
                : []),
            ]}
          />
          {v.legadoTexto && v.legadoTexto !== v.modelo && (
            <p className="mt-2 text-[12px] italic text-fg-faint">Anotado antes: {v.legadoTexto}</p>
          )}
          {editando !== i && (
            <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
              <Button type="button" size="sm" variant="ghost" className="min-h-10" onClick={() => abrirEdicao(i)}>
                Editar
              </Button>
              {v.id !== "legado" &&
                (confirmandoRemocao === v.id ? (
                  <>
                    <span className="text-[12px] text-fg-dim">Remover este veículo?</span>
                    <Button
                      type="button"
                      size="sm"
                      variant="subtle"
                      className="min-h-10 text-danger"
                      aria-label={`Confirmar a remoção de ${v.modelo}`}
                      onClick={() => void remover(v)}
                    >
                      Sim, remover
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="min-h-10"
                      onClick={() => setConfirmandoRemocao(null)}
                    >
                      Cancelar
                    </Button>
                  </>
                ) : (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="min-h-10 text-fg-dim hover:text-danger"
                    aria-label={`Remover ${v.modelo}`}
                    onClick={() => setConfirmandoRemocao(v.id)}
                  >
                    Remover
                  </Button>
                ))}
            </div>
          )}
        </div>
      ))}

      {editando !== null ? (
        <form onSubmit={(e) => void salvarForm(e)} className="space-y-2.5 rounded-card border border-line bg-surface-2 p-3">
          <div className="grid gap-2.5 sm:grid-cols-2">
            <Field label="Placa" htmlFor="vei-placa">
              <Input id="vei-placa" value={form.placa} onChange={campo("placa")} placeholder="ABC1D23 ou ABC-1234" className="font-mono" />
            </Field>
            <Field label="Modelo" htmlFor="vei-modelo">
              <Input id="vei-modelo" value={form.modelo} onChange={campo("modelo")} placeholder="Ex.: Civic" />
            </Field>
            <Field label="Marca" htmlFor="vei-marca">
              <Input id="vei-marca" value={form.marca} onChange={campo("marca")} placeholder="Ex.: Honda" />
            </Field>
            <Field label="Ano" htmlFor="vei-ano">
              <Input id="vei-ano" inputMode="numeric" value={form.ano} onChange={campo("ano")} placeholder="2021" />
            </Field>
            <Field label="Motor" htmlFor="vei-motor">
              <Input id="vei-motor" value={form.motor} onChange={campo("motor")} placeholder="Ex.: 1.5 turbo" />
            </Field>
            <Field label="Medida do pneu" htmlFor="vei-medida">
              <Input id="vei-medida" value={form.medidaPneu} onChange={campo("medidaPneu")} placeholder="205/55 R16 91V" />
            </Field>
            <Field label="Km atual" htmlFor="vei-km">
              <Input id="vei-km" inputMode="numeric" value={form.kmAtual} onChange={campo("kmAtual")} placeholder="Ex.: 58000" />
            </Field>
            <Field label="Data do km" htmlFor="vei-kmem">
              <Input id="vei-kmem" type="date" value={form.kmEm} onChange={campo("kmEm")} />
            </Field>
            <Field label="Último óleo (data)" htmlFor="vei-oleodata">
              <Input id="vei-oleodata" type="date" value={form.oleoData} onChange={campo("oleoData")} />
            </Field>
            <Field label="Último óleo (km)" htmlFor="vei-oleokm">
              <Input id="vei-oleokm" inputMode="numeric" value={form.oleoKm} onChange={campo("oleoKm")} />
            </Field>
            <Field label="Última revisão (data)" htmlFor="vei-revdata">
              <Input id="vei-revdata" type="date" value={form.revisaoData} onChange={campo("revisaoData")} />
            </Field>
            <Field label="Última revisão (km)" htmlFor="vei-revkm">
              <Input id="vei-revkm" inputMode="numeric" value={form.revisaoKm} onChange={campo("revisaoKm")} />
            </Field>
            <Field label="Próximo serviço" htmlFor="vei-prox">
              <Input id="vei-prox" value={form.proximoServico} onChange={campo("proximoServico")} placeholder="Ex.: revisão" />
            </Field>
            <Field label="Próximo (data)" htmlFor="vei-proxdata">
              <Input id="vei-proxdata" type="date" value={form.proximoData} onChange={campo("proximoData")} />
            </Field>
            <Field label="Próximo (km)" htmlFor="vei-proxkm">
              <Input id="vei-proxkm" inputMode="numeric" value={form.proximoKm} onChange={campo("proximoKm")} />
            </Field>
          </div>
          {medidaEstranha && (
            <p className="text-[12px] text-warn">Confere a medida do pneu — o formato usado é 205/55 R16.</p>
          )}
          <label className="flex min-h-10 cursor-pointer items-center gap-2.5 text-[13px] text-fg">
            <input
              type="checkbox"
              checked={form.principal}
              onChange={(e) => setForm((f) => ({ ...f, principal: e.target.checked }))}
              className="h-4 w-4 shrink-0 accent-accent"
            />
            Veículo principal (o das respostas prontas e da lista)
          </label>
          <div className="flex flex-wrap justify-end gap-1.5">
            <Button type="button" size="sm" variant="ghost" className="min-h-10" onClick={() => setEditando(null)}>
              Cancelar
            </Button>
            <Button type="submit" size="sm" className="min-h-10" loading={salvando}>
              Salvar veículo
            </Button>
          </div>
        </form>
      ) : (
        <Button type="button" size="sm" variant="subtle" className="min-h-10" onClick={abrirNovo}>
          + Adicionar veículo
        </Button>
      )}
    </div>
  );
}

type CargaFicha = "carregando" | "pronta" | "erro";

function FichaCrm({ slug, nome }: { slug: string; nome: string }) {
  const [editando, setEditando] = useState(false);
  const [contato, setContato] = useState<ContatoCrm | null>(null);
  const [email, setEmail] = useState("");
  const [empresa, setEmpresa] = useState("");
  const [notas, setNotas] = useState("");
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [carga, setCarga] = useState<CargaFicha>("carregando");
  const [tentativa, setTentativa] = useState(0);

  useEffect(() => {
    let alive = true;
    setCarga("carregando");
    setEditando(false);
    setErro(null);
    lerJsonCompartilhado<{ contato?: ContatoCrm | null }>(`/api/contatos-crm?id=${encodeURIComponent(slug)}`, {
      forcar: tentativa > 0,
    })
      .then((d) => {
        if (!d) throw new Error("ficha indisponível");
        return d;
      })
      .then((d) => {
        if (!alive) return;
        setErro(null);
        setCarga("pronta");
        // null = ausência confirmada (cadastro novo); objeto = ficha existente.
        setContato(d.contato ?? null);
        setEmail(d.contato?.email ?? "");
        setEmpresa(d.contato?.empresa ?? "");
        setNotas(d.contato?.notas ?? "");
      })
      .catch(() => {
        // Sem o aviso, o formulário abriria vazio e "Salvar" apagaria a ficha existente.
        if (alive) {
          setErro("Não foi possível carregar a ficha deste cliente.");
          setCarga("erro");
        }
      });
    return () => {
      alive = false;
    };
  }, [slug, tentativa]);

  function restaurarCampos() {
    setEmail(contato?.email ?? "");
    setEmpresa(contato?.empresa ?? "");
    setNotas(contato?.notas ?? "");
    setErro(null);
    setEditando(false);
  }

  async function salvar(e: React.FormEvent) {
    e.preventDefault();
    if (salvando || carga !== "pronta") return;
    setSalvando(true);
    setErro(null);
    try {
      const res = await fetch("/api/contatos-crm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payloadFichaContato(slug, { email, empresa, notas })),
      });
      const d = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; contato?: ContatoCrm };
      if (res.ok && d.contato) {
        invalidarLeituras("/api/contatos-crm");
        setContato(d.contato);
        setEmail(d.contato.email ?? "");
        setEmpresa(d.contato.empresa ?? "");
        setNotas(d.contato.notas ?? "");
        setEditando(false);
      } else {
        setErro(d.error ?? "Não foi possível salvar a ficha. Tente de novo.");
      }
    } catch {
      setErro("Não foi possível salvar a ficha. Confira a conexão e tente de novo.");
    } finally {
      setSalvando(false);
    }
  }

  if (carga === "carregando") {
    return <p className="text-[12.5px] text-fg-faint">Carregando ficha…</p>;
  }

  if (carga === "erro") {
    return (
      <div>
        <p role="alert" className="mb-2 text-[12.5px] text-danger">
          {erro ?? "Não foi possível carregar a ficha deste cliente."}
        </p>
        <Button variant="subtle" size="sm" onClick={() => setTentativa((t) => t + 1)}>
          Tentar de novo
        </Button>
      </div>
    );
  }

  if (editando) {
    return (
      <form onSubmit={(e) => void salvar(e)} className="space-y-2.5">
        <Field label="E-mail" htmlFor="crm-email">
          <Input id="crm-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="cliente@empresa.com" />
        </Field>
        <Field label="Empresa" htmlFor="crm-empresa">
          <Input id="crm-empresa" value={empresa} onChange={(e) => setEmpresa(e.target.value)} placeholder="Nome da empresa" />
        </Field>
        <Field label="Notas do cliente" htmlFor="crm-notas">
          <Textarea id="crm-notas" rows={2} value={notas} onChange={(e) => setNotas(e.target.value)} />
        </Field>
        {erro && (
          <p role="alert" className="text-[12.5px] text-danger">
            {erro}
          </p>
        )}
        <div className="flex justify-end gap-1.5">
          <Button type="button" size="sm" variant="ghost" onClick={restaurarCampos}>
            Cancelar
          </Button>
          <Button type="submit" size="sm" loading={salvando} disabled={carga !== "pronta"}>
            Salvar
          </Button>
        </div>
      </form>
    );
  }

  const temDados = Boolean(contato?.email || contato?.empresa || contato?.notas);
  return (
    <div>
      {temDados ? (
        <Pares
          itens={[
            ...(contato?.email ? [{ rotulo: "E-mail", valor: contato.email }] : []),
            ...(contato?.empresa ? [{ rotulo: "Empresa", valor: contato.empresa }] : []),
            ...(contato?.notas ? [{ rotulo: "Notas", valor: contato.notas }] : []),
          ]}
        />
      ) : (
        <p className="text-[12.5px] text-fg-faint">Sem dados complementares salvos neste contato.</p>
      )}
      <Button variant="ghost" size="sm" className="-ml-2.5 mt-2" onClick={() => setEditando(true)}>
        {temDados ? "Editar ficha CRM" : "Preencher ficha CRM"}
      </Button>
    </div>
  );
}
