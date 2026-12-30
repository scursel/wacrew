"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { SeloLinha } from "@/app/components/caixa/SeloLinha";
import { useRotas } from "@/app/components/RotasPainel";
import { AnelEspera, Avatar, Button, CabecalhoPagina, Contador, EmptyState, Etiqueta, Segmentado, cn } from "@/app/components/ui";
import type { ClienteLinha } from "@/lib/clientes";
import type { NivelSla } from "@/lib/sla";
import { type ColunaId, type EscolhaColunas, alternarColuna, colunasDoHtml } from "@/lib/clientes-colunas";
import {
  type ChaveOrdem,
  type Ordem,
  contagemDosSegmentos,
  contarParados,
  ehTrabalho,
  filtrarLinhas,
  ordenarLinhas,
  rotuloUltimaMsg,
  totaisDaTabela,
} from "@/lib/clientes-tabela";
import type { KanbanState } from "@/lib/kanban";
import { BarraClientes, type FiltrosExtras } from "./BarraClientes";
import { KanbanBoard } from "./KanbanBoard";
import { MetricasResumo } from "./MetricasResumo";
import { TabelaClientes } from "./TabelaClientes";

type Modo = "tabela" | "quadro";
type Contexto = "trabalho" | "tudo";

/** Card com o nível do SLA avizado pelo servidor, quando o departamento tem meta; ausente, o anel segue a régua de tempo. */
type LinhaComSla = ClienteLinha & { slaNivel?: NivelSla | null };

/** O valor antigo "kanban" continua abrindo no Quadro. */
const CHAVE_MODO = "wac-clientes-modo";
const CHAVE_CTX = "wac-clientes-contexto";
const CHAVE_ORDEM = "wac-clientes-ordem";
const CHAVE_COLUNAS = "wac-clientes-colunas";
const CHAVE_METRICAS = "wac-metricas-aberto";
/** Etiquetas sugeridas antes do primeiro uso (as em uso nos chats somam a estas). */
const SEMENTES = ["Pessoal"];
const ORDEM_PADRAO: Ordem = { chave: "espera", desc: true };
const SEM_FILTRO: FiltrosExtras = { segmento: "todos", etiqueta: null };
const CHAVES_ORDEM: ChaveOrdem[] = ["espera", "atividade", "ultima", "nome", "orcamento"];

function ler(chave: string): string | null {
  try {
    return window.localStorage.getItem(chave);
  } catch {
    return null;
  }
}

function gravar(chave: string, valor: string | null) {
  try {
    if (valor === null) window.localStorage.removeItem(chave);
    else window.localStorage.setItem(chave, valor);
  } catch {
    // Sem armazenamento local, a escolha vale só até recarregar.
  }
}

/** Tabela e Quadro dos clientes, com os filtros, a ordem e as colunas guardados no navegador. */
export function ClientesView({ linhas, kanban, agoraMs }: { linhas: LinhaComSla[]; kanban: KanbanState; agoraMs: number }) {
  const router = useRouter();
  const rotas = useRotas();
  const [modo, setModo] = useState<Modo>("tabela");
  const [contexto, setContexto] = useState<Contexto>("trabalho");
  const [filtros, setFiltros] = useState<FiltrosExtras>(SEM_FILTRO);
  const [busca, setBusca] = useState("");
  const [ordem, setOrdem] = useState<Ordem>(ORDEM_PADRAO);
  const [escolha, setEscolha] = useState<EscolhaColunas>(null);
  const [metricas, setMetricas] = useState(false);
  const [importAberto, setImportAberto] = useState(false);
  const [csvTexto, setCsvTexto] = useState("");
  const [importando, setImportando] = useState(false);
  const [importRes, setImportRes] = useState<string | null>(null);

  // Mantém a tela viva: atualiza a cada 15 s, parado com a aba escondida.
  useEffect(() => {
    const id = setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, 15_000);
    return () => clearInterval(id);
  }, [router]);

  useEffect(() => {
    if (ler(CHAVE_MODO) === "kanban") setModo("quadro");
    if (ler(CHAVE_CTX) === "tudo") setContexto("tudo");
    if (ler(CHAVE_METRICAS) === "1") setMetricas(true);
    try {
      const o = JSON.parse(ler(CHAVE_ORDEM) ?? "null") as Partial<Ordem> | null;
      if (o && CHAVES_ORDEM.includes(o.chave as ChaveOrdem)) setOrdem({ chave: o.chave as ChaveOrdem, desc: o.desc !== false });
      const c = JSON.parse(ler(CHAVE_COLUNAS) ?? "null") as unknown;
      if (c && typeof c === "object" && !Array.isArray(c)) setEscolha(c as EscolhaColunas);
    } catch {
      // Escolha guardada ilegível: fica o padrão.
    }
  }, []);

  const conhecidas = useMemo(() => [...new Set([...SEMENTES, ...linhas.flatMap((c) => c.etiquetas)])], [linhas]);
  const doContexto = contexto === "trabalho" ? linhas.filter(ehTrabalho) : linhas;
  const esperando = doContexto.filter((l) => l.aguardando && !l.silenciado).length;
  const parados = contarParados(doContexto, agoraMs);
  const todosFiltros = { contexto, busca, ...filtros };
  const visiveis = ordenarLinhas(filtrarLinhas(linhas, todosFiltros), ordem);
  const contagem = contagemDosSegmentos(linhas, todosFiltros);
  const comFiltro = busca.trim() !== "" || filtros.segmento !== "todos" || filtros.etiqueta !== null;

  function trocarModo(m: Modo) {
    setModo(m);
    gravar(CHAVE_MODO, m === "quadro" ? "kanban" : "grade");
  }
  function trocarContexto(c: Contexto) {
    setContexto(c);
    gravar(CHAVE_CTX, c);
  }
  function trocarOrdem(o: Ordem) {
    setOrdem(o);
    gravar(CHAVE_ORDEM, JSON.stringify(o));
  }
  /** Clique no cabeçalho: a mesma coluna inverte o sentido; outra começa do maior (nome, de A a Z). */
  function ordenarPor(chave: ChaveOrdem) {
    trocarOrdem(ordem.chave === chave && chave !== "espera" ? { chave, desc: !ordem.desc } : { chave, desc: chave !== "nome" });
  }
  function alternar(id: ColunaId) {
    const nova = alternarColuna(escolha, id, window.matchMedia("(min-width: 1600px)").matches);
    setEscolha(nova);
    gravar(CHAVE_COLUNAS, JSON.stringify(nova));
  }
  function restaurarColunas() {
    setEscolha(null);
    gravar(CHAVE_COLUNAS, null);
  }
  function alternarMetricas() {
    setMetricas((m) => {
      gravar(CHAVE_METRICAS, m ? "0" : "1");
      return !m;
    });
  }
  function limparFiltros() {
    setFiltros(SEM_FILTRO);
    setBusca("");
  }

  const total = doContexto.length;
  const subtitulo =
    contexto === "trabalho"
      ? `${total} ${total === 1 ? "cliente" : "clientes"}`
      : `${total} ${total === 1 ? "conversa" : "conversas"}, pessoais incluídas`;

  const vazio = comFiltro ? (
    <EmptyState
      title="Nenhum cliente com esses filtros"
      description="Tire um filtro ou mude a busca para ver mais gente."
      acao={
        <Button variant="subtle" size="sm" onClick={limparFiltros}>
          Limpar filtros
        </Button>
      }
    />
  ) : (
    <EmptyState
      title={contexto === "trabalho" ? "Nenhum cliente ainda" : "Nenhuma conversa ainda"}
      description={
        contexto === "trabalho"
          ? "Quem recebeu orçamento (texto, PDF ou foto) aparece aqui sozinho. Também entram grupos acompanhados e conversas com etiqueta. As outras ficam em Todas as conversas."
          : "As conversas aparecem aqui assim que a primeira mensagem chegar."
      }
    />
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <CabecalhoPagina
        variante="barra"
        titulo="Clientes"
        subtitulo={
          <span className="max-[860px]:hidden">
            {subtitulo}
            {esperando > 0 && (
              <>
                {" · "}
                <span className="font-mono tabular-nums">{esperando - parados}</span> esperando resposta
              </>
            )}
            {parados > 0 && (
              <>
                {" · "}
                <span className="font-mono tabular-nums">{parados}</span> {parados === 1 ? "parado" : "parados"} há mais de 7 dias
              </>
            )}
          </span>
        }
        acoes={
          <div className="flex flex-wrap items-center gap-2">
            <a
              href="/api/contatos-crm?formato=csv"
              className="inline-flex h-8 items-center rounded-control border border-line bg-surface px-2.5 text-[12.5px] font-medium text-fg-dim hover:bg-surface-2 hover:text-fg"
            >
              Exportar CSV
            </a>
            <Button
              type="button"
              size="sm"
              variant="subtle"
              onClick={() => {
                setImportRes(null);
                setImportAberto(true);
              }}
            >
              Importar CSV
            </Button>
            <Segmentado<Modo>
              rotulo="Exibição"
              opcoes={[
                { valor: "tabela", rotulo: "Tabela" },
                { valor: "quadro", rotulo: "Quadro" },
              ]}
              valor={modo}
              aoMudar={trocarModo}
            />
          </div>
        }
      />
      <BarraClientes
        contexto={contexto}
        aoMudarContexto={trocarContexto}
        filtros={filtros}
        aoMudarFiltros={setFiltros}
        contagem={contagem}
        busca={busca}
        aoBuscar={setBusca}
        etiquetas={conhecidas}
        ordem={ordem}
        aoOrdenar={trocarOrdem}
        escolha={escolha}
        aoAlternarColuna={alternar}
        aoRestaurarColunas={restaurarColunas}
        mostrarColunas={modo === "tabela"}
        metricasAbertas={metricas}
        aoAlternarMetricas={alternarMetricas}
      />
      {metricas && <MetricasResumo />}
      {modo === "tabela" ? (
        <>
          <div className="flex min-h-0 flex-1 flex-col max-[860px]:hidden">
            <TabelaClientes
              linhas={visiveis}
              colunas={colunasDoHtml(escolha)}
              escolha={escolha}
              ordem={ordem}
              aoOrdenar={ordenarPor}
              totais={totaisDaTabela(visiveis)}
              conhecidas={conhecidas}
              agoraMs={agoraMs}
              vazio={vazio}
            />
          </div>
          {/* No celular a tabela larga (1080px) empilha em cartões, sem rolagem horizontal. */}
          <div className="hidden flex-1 overflow-y-auto bg-bg max-[860px]:block">
            {visiveis.length === 0 ? (
              vazio
            ) : (
              <ul className="flex flex-col gap-2 p-3">
                {visiveis.map((l) => (
                  <li key={l.slug}>
                    <Link
                      href={rotas.chat(l.slug)}
                      className={cn(
                        "flex min-h-[64px] flex-col gap-1 rounded-card border border-line bg-surface p-3.5 [box-shadow:var(--shadow-card)]",
                        l.silenciado && "opacity-60",
                      )}
                    >
                      <span className="flex items-center gap-2.5">
                        <Avatar nome={l.nome} tipo={l.tipo} fotoUrl={l.avatarPath ? rotas.midia(l.avatarPath) : null} tamanho="sm" />
                        <span className="min-w-0 flex-1 truncate text-[14px] font-semibold text-fg">{l.nome}</span>
                        {l.linhaRotulo && <SeloLinha rotulo={l.linhaRotulo} cor={l.linhaCor} />}
                        <Contador n={l.naoLidas} destaque={!l.silenciado} tom={l.temMsgNova ? "ok" : undefined} />
                        {l.aguardando && <AnelEspera ms={l.waitingMs} nivel={l.slaNivel ?? null} nova={l.temMsgNova} />}
                      </span>
                      {l.veiculo && <span className="font-mono text-[12px] font-medium text-fg-dim">{l.veiculo}</span>}
                      {l.etiquetas.length > 0 && (
                        <span className="flex flex-wrap gap-1">
                          {l.etiquetas.slice(0, 3).map((e) => (
                            <Etiqueta key={e} nome={e} tamanho="sm" />
                          ))}
                          {l.etiquetas.length > 3 && <span className="text-[11px] text-fg-faint">+{l.etiquetas.length - 3}</span>}
                        </span>
                      )}
                      <span className="flex items-baseline justify-between gap-2 text-[12px] text-fg-faint">
                        <span className="min-w-0 truncate">{l.ultimaPreview ?? ""}</span>
                        <span className="shrink-0 font-mono tabular-nums">{rotuloUltimaMsg(l.ultimaTimestamp, agoraMs)}</span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      ) : visiveis.length === 0 ? (
        <div className="flex-1 bg-bg">{vazio}</div>
      ) : (
        <KanbanBoard cards={visiveis} inicial={kanban} conhecidas={conhecidas} />
      )}

      {importAberto && (
        <div
          className="overlay-in fixed inset-0 z-50 flex items-center justify-center bg-scrim p-4 backdrop-blur-[2px]"
          onClick={() => setImportAberto(false)}
          role="presentation"
        >
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={async (e) => {
              e.preventDefault();
              if (!csvTexto.trim() || importando) return;
              setImportando(true);
              setImportRes(null);
              try {
                const res = await fetch("/api/contatos-crm", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ acao: "importar", csv: csvTexto }),
                });
                const d = (await res.json().catch(() => ({}))) as { ok?: boolean; importados?: number; ignorados?: number; error?: string };
                if (!res.ok || !d.ok) throw new Error(d.error ?? "Erro ao importar");
                setImportRes(`Importados: ${d.importados ?? 0} · Ignorados: ${d.ignorados ?? 0}`);
                router.refresh();
              } catch (err) {
                setImportRes(err instanceof Error ? err.message : "Falha na importação");
              } finally {
                setImportando(false);
              }
            }}
            className="pop-in w-full max-w-lg space-y-3 rounded-[14px] border border-line bg-surface p-5 [box-shadow:var(--float)]"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-[15px] font-semibold text-fg">Importar contatos CSV</h3>
              <button
                type="button"
                onClick={() => setImportAberto(false)}
                className="text-[13px] text-fg-faint hover:text-fg"
              >
                Fechar
              </button>
            </div>
            <p className="text-[12.5px] text-fg-dim">
              Cabeçalho suportado: <code>nome,telefone,email,empresa,cargo,notas,etiquetas</code>
            </p>
            <input
              type="file"
              accept=".csv,text/csv"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (!f) return;
                void f.text().then(setCsvTexto);
              }}
              className="block w-full text-[12.5px] text-fg-dim"
            />
            <textarea
              rows={6}
              value={csvTexto}
              onChange={(e) => setCsvTexto(e.target.value)}
              placeholder={"nome,telefone,empresa\nJoão Silva,5511999990000,Auto Center"}
              className="w-full rounded-control border border-line bg-surface-2 p-2.5 font-mono text-[12px] text-fg focus:border-accent focus:outline-none"
            />
            {importRes && <p className="text-[12.5px] text-fg-dim">{importRes}</p>}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" size="sm" onClick={() => setImportAberto(false)}>
                Cancelar
              </Button>
              <Button type="submit" size="sm" loading={importando} disabled={!csvTexto.trim()}>
                Importar
              </Button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
