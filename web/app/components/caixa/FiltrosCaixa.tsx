"use client";

import Link from "next/link";
import { type RefObject, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  type DadosFila,
  type Fila,
  type VistaFila,
  type OrdenacaoFila,
  type FiltroTipoConversa,
  normalizar,
} from "@/lib/caixa";
import {
  atalhosFila,
  filtrosAtivos,
  nomesVistas,
  ordenacoes,
  podeOrdenar,
  tiposConversa,
  trocarVista,
  vistasDisponiveis,
  type FiltrosFila,
} from "@/lib/filtros-caixa";
import { Icone } from "../ui";
import "./filtros-caixa.css";

interface Props {
  dono: boolean;
  abertas: number;
  modoBulk: boolean;
  toggleBulk: () => void;
  selecionados: FiltrosFila;
  padrao: FiltrosFila;
  aplicar: (filtros: FiltrosFila) => void;
  contar: (filtros: FiltrosFila) => number;
  contagens: Fila["contagens"] & { nao_lidas: number; adiadas: number } & Partial<Record<VistaFila, number>>;
  porLinha: Fila["contagensPorLinha"];
  filtro: string;
  setFiltro: (busca: string) => void;
  departamentos: DadosFila["departamentos"];
  linhas: NonNullable<DadosFila["linhas"]>;
  todasEtiquetas: string[];
}

const explicacao = {
  todas: "Todas as conversas diretas",
  fila: "Conversas aguardando atendimento sem responsável",
  esperando: "Conversas que aguardam uma resposta, mesmo as já lidas",
  nao_lidas: "Conversas com mensagens novas ou marcadas como não lidas",
  minhas: "Conversas atribuídas a você",
};

const curta = (n: number) => (n > 99 ? "99+" : n);
function Campo<T extends string>({
  label,
  value,
  name,
  options,
  change,
}: {
  label: string;
  value: T;
  name: string;
  options: [T, string][];
  change: (valor: T) => void;
}) {
  return (
    <label className="wf-field">
      <span>{label}</span>
      <span className="wf-select">
        <select aria-label={label} name={name} value={value} onChange={(e) => change(e.target.value as T)}>
          {options.map(([key, text]) => (
            <option key={key} value={key}>
              {text}
            </option>
          ))}
        </select>
        <Icone nome="chev-d" tamanho={15} />
      </span>
    </label>
  );
}

function PainelFiltros({
  props,
  botaoFiltros,
  fechar,
}: {
  props: Props;
  botaoFiltros: RefObject<HTMLButtonElement | null>;
  fechar: () => void;
}) {
  const { selecionados, padrao, departamentos, linhas, todasEtiquetas, contar, contagens, dono, filtro } = props;
  const ref = useRef<HTMLDialogElement>(null);
  const [filtros, setFiltros] = useState(selecionados);
  const [tagBusca, setTagBusca] = useState("");
  const [todas, setTodas] = useState(false);
  const opcoes = vistasDisponiveis(dono);
  const tipos = Object.entries(tiposConversa).filter(([tipo]) => filtros.vista !== "todas" || tipo !== "todos");
  const disponiveis = [
    ...new Set(
      todasEtiquetas.length > 8
        ? [...selecionados.etiquetas, ...todasEtiquetas]
        : [...todasEtiquetas, ...filtros.etiquetas],
    ),
  ];
  const busca = normalizar(tagBusca);
  const tags = disponiveis.filter((t) => normalizar(t).includes(busca));

  const principais = tags.filter((tag, i) => i < 8 || filtros.etiquetas.includes(tag));
  const restantes = tags.length - principais.length;
  const mudar = (patch: Partial<FiltrosFila>) => setFiltros((anteriores) => ({ ...anteriores, ...patch }));
  const total = useMemo(() => contar(filtros), [filtros, contar]);
  useLayoutEffect(() => {
    const d = ref.current;
    const botao = botaoFiltros.current;
    if (!d || !botao) return;
    d.showModal();
    const posicionar = () => {
      const box = (botao.closest("header") ?? botao).getBoundingClientRect();
      if (innerWidth > 650) d.style.width = `${Math.min(340, box.width - 22)}px`;
      else d.style.removeProperty("width");
      const top = botao.getBoundingClientRect().bottom + 7;
      const bottom = innerHeight - 12;
      const ideal = Math.max(12, Math.min(top, bottom - d.offsetHeight));
      d.style.left = `${Math.max(8, Math.min(innerWidth - d.offsetWidth - 8, box.right - d.offsetWidth - 11))}px`;
      d.style.top = `${ideal}px`;
    };
    const resize = new ResizeObserver(posicionar);
    resize.observe(d);
    posicionar();
    addEventListener("resize", posicionar);
    d.querySelector("select")?.focus({ preventScroll: true });
    return () => {
      removeEventListener("resize", posicionar);
      resize.disconnect();
      d.close();
      botao.focus({ preventScroll: true });
    };
  }, [botaoFiltros]);
  const atuais = filtrosAtivos(filtros, padrao, departamentos, linhas);
  return (
    <dialog
      className="wf-dialog"
      aria-labelledby="wf-title"
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        fechar();
      }}
      onKeyDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        if (e.target === e.currentTarget) fechar();
      }}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          props.aplicar({ ...filtros, linha: linhas.length > 1 ? filtros.linha : "todas" });
          fechar();
        }}
      >
        <div className="wf-head">
          <h2 id="wf-title">Filtros</h2>
          <button
            aria-label="Fechar filtros sem aplicar"
            title="Fechar sem aplicar"
            type="button"
            className="wf-quiet"
            onClick={fechar}
          >
            <Icone nome="x" tamanho={18} />
          </button>
        </div>
        <div className="wf-body">
          <Campo<VistaFila>
            name="vista"
            label="Mostrar"
            value={filtros.vista}
            options={opcoes.map((v) => [v, nomesVistas[v] + (contagens[v] != null ? ` (${contagens[v]})` : "")])}
            change={(vista) => setFiltros(trocarVista(filtros, vista))}
          />
          {filtros.vista === "departamento" &&
            (departamentos.length ? (
              <Campo
                name="depto"
                label="Departamento"
                value={filtros.departamento}
                options={departamentos
                  .map((d): [string, string] => [d.id, d.nome])
                  .concat(dono ? [] : [["", "Todos os meus"]])}
                change={(departamento) => mudar({ departamento })}
              />
            ) : (
              <p className="wf-hint">Nenhum departamento disponível.</p>
            ))}
          {linhas.length > 1 && (
            <Campo
              name="linha"
              label="Linha"
              value={filtros.linha}
              options={[
                ["todas", "Todas as linhas"],
                ...linhas.map((l): [string, string] => {
                  const n = props.porLinha?.[l.id]?.naoLidas;
                  return [l.id, l.rotulo + (n ? ` (${n} não lidas)` : "")];
                }),
              ]}
              change={(linha) => mudar({ linha })}
            />
          )}
          {podeOrdenar(filtros.vista) && (
            <Campo<OrdenacaoFila>
              name="ordem"
              label="Ordenar por"
              value={filtros.ordenacao}
              options={Object.entries(ordenacoes) as [OrdenacaoFila, string][]}
              change={(ordem) => mudar({ ordenacao: ordem })}
            />
          )}
          <fieldset className="wf-types">
            <legend>Tipo de conversa</legend>
            <div>
              {tipos.map(([k, label]) => (
                <label key={k} data-on={k === filtros.tipo}>
                  <input
                    type="radio"
                    name="tipo"
                    value={k}
                    checked={k === filtros.tipo}
                    onChange={() => mudar({ tipo: k as FiltroTipoConversa })}
                  />
                  {label}
                </label>
              ))}
            </div>
          </fieldset>
          {disponiveis.length > 0 && (
            <fieldset className="wf-labels">
              <legend>Etiquetas</legend>
              {disponiveis.length > 8 && (
                <input
                  type="search"
                  aria-label="Pesquisar etiquetas"
                  placeholder="Pesquisar etiquetas"
                  value={tagBusca}
                  onChange={(e) => setTagBusca(e.target.value)}
                />
              )}
              <div className="wf-tags">
                {(todas || busca ? tags : principais).map((tag) => {
                  const marcada = filtros.etiquetas.includes(tag);
                  return (
                    <button
                      key={tag}
                      type="button"
                      data-long={tag.length > 14}
                      title={tag}
                      aria-pressed={marcada}
                      onClick={() =>
                        mudar({
                          etiquetas: marcada ? filtros.etiquetas.filter((t) => t !== tag) : [...filtros.etiquetas, tag],
                        })
                      }
                    >
                      {marcada ? <Icone nome="check" tamanho={14} /> : <span aria-hidden>#</span>}
                      <span>{tag}</span>
                    </button>
                  );
                })}
                {!tags.length && <p className="wf-hint">Nenhuma etiqueta encontrada.</p>}
                {restantes > 0 && !busca && (
                  <button type="button" onClick={() => setTodas(!todas)}>
                    {todas ? "Ver menos" : `+${restantes} ${restantes === 1 ? "etiqueta" : "etiquetas"}`}
                  </button>
                )}
              </div>
              {filtros.etiquetas.length > 1 && (
                <p className="wf-hint">A conversa precisa ter todas as etiquetas marcadas.</p>
              )}
            </fieldset>
          )}
          {filtro.trim() && <p className="wf-hint">A busca por “{filtro.trim()}” será mantida.</p>}
          {total === 0 && <p className="wf-hint">Nenhuma conversa nesta combinação.</p>}
        </div>
        <div className="wf-actions">
          <button
            type="button"
            className="wf-reset"
            disabled={filtros.vista === padrao.vista && !atuais.length && !tagBusca}
            onClick={() => {
              setFiltros(padrao);
              setTagBusca("");
              setTodas(false);
            }}
          >
            Limpar filtros
          </button>
          <button type="submit" className="wf-confirm">
            <span aria-live="polite">
              {total ? (total === 1 ? "Ver 1 conversa" : `Ver ${total} conversas`) : "Aplicar filtros"}
            </span>
          </button>
        </div>
      </form>
    </dialog>
  );
}

export function FiltrosCaixa(props: Props) {
  const {
    dono,
    abertas,
    modoBulk,
    toggleBulk,
    selecionados: filtros,
    padrao,
    aplicar,
    contagens,
    filtro,
    setFiltro,
    departamentos,
    linhas,
  } = props;
  const [aberto, setAberto] = useState(false);
  const botaoFiltros = useRef<HTMLButtonElement>(null);
  const campoBusca = useRef<HTMLInputElement>(null);
  const ativos = filtrosAtivos(filtros, padrao, departamentos, linhas);
  const abrir = () => setAberto(true);
  const status = abertas === 0 ? "Tudo em dia" : abertas + (abertas === 1 ? " aberta" : " abertas");
  const maximo = atalhosFila.reduce((acc, v) => Math.max(acc, contagens[v] || 0), 0);
  return (
    <header className="wf-wrap">
      <div className="wf-title">
        <h1>Caixa de entrada</h1>
        <span className="wf-total" title={status} role="status" aria-label={status}>
          {curta(abertas)}
          <span>{abertas === 1 ? " aberta" : " abertas"}</span>
        </span>
        {dono && (
          <div className="wf-tools">
            <button
              type="button"
              aria-label={modoBulk ? "Cancelar seleção" : "Selecionar conversas"}
              title={modoBulk ? "Cancelar seleção" : "Selecionar conversas"}
              aria-pressed={modoBulk}
              onClick={toggleBulk}
            >
              {modoBulk ? (
                <Icone nome="x" tamanho={18} />
              ) : (
                <span className="wf-toggle">
                  <Icone nome="check" tamanho={12} />
                </span>
              )}
            </button>
            <button
              type="button"
              className="wf-global"
              aria-label="Buscar conversa ou mensagem"
              title="Buscar conversa ou mensagem"
              onClick={() => window.dispatchEvent(new Event("cmdk:aberto"))}
            >
              <Icone nome="search" tamanho={17} />
            </button>
            <Link href="/novo" aria-label="Nova conversa" title="Nova conversa">
              <Icone nome="plus" tamanho={20} />
            </Link>
          </div>
        )}
      </div>
      <div className="wf-toolbar">
        <div className="wf-search">
          <label>
            <Icone nome="search" tamanho={16} />
            <input
              type="text"
              ref={campoBusca}
              value={filtro}
              aria-label="Buscar cliente, placa ou etiqueta"
              placeholder="Nome, placa ou etiqueta"
              autoComplete="off"
              spellCheck={false}
              onChange={(e) => setFiltro(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape" && filtro) {
                  e.preventDefault();
                  e.stopPropagation();
                  setFiltro("");
                }
              }}
            />
          </label>
          {filtro && (
            <button
              type="button"
              aria-label="Limpar busca"
              onClick={() => {
                setFiltro("");
                campoBusca.current?.focus();
              }}
            >
              <Icone nome="x" tamanho={15} />
            </button>
          )}
        </div>
        <button
          type="button"
          ref={botaoFiltros}
          className="wf-button"
          data-active={ativos.length > 0}
          aria-haspopup="dialog"
          aria-expanded={aberto}
          onClick={abrir}
          title="Mais filtros"
          aria-label={
            ativos.length === 1 ? "Filtros · 1 ativo" : ativos.length ? `Filtros · ${ativos.length} ativos` : "Mais filtros"
          }
        >
          {ativos.length ? <span>{ativos.length}</span> : <Icone nome="sliders" tamanho={15} />} Filtros
        </button>
      </div>
      <fieldset aria-label="Mostrar" className="wf-fast" data-big={maximo > 9}>
        {atalhosFila.map((v) => {
          const n = contagens[v];
          const total = n == null ? "" : ` · ${n}`;
          return (
            <button
              key={v}
              type="button"
              aria-pressed={filtros.vista === v && !(v === "todas" && filtros.tipo === "grupo")}
              title={explicacao[v] + total}
              aria-label={nomesVistas[v] + total}
              onClick={() => aplicar(v === "todas" ? padrao : trocarVista(filtros, v))}
            >
              {nomesVistas[v]} {n != null && n > 0 && <span>{curta(n)}</span>}
            </button>
          );
        })}
      </fieldset>
      {!!ativos.length && (
        <fieldset className="wf-chips" aria-label="Filtros ativos">
          {ativos.slice(0, 2).map(({ rotulo: title, remover: patch }, i) => (
            <button
              type="button"
              key={i + title}
              aria-label={`Remover filtro ${title}`}
              title={`Remover ${title}`}
              onClick={() => {
                aplicar({ ...filtros, ...patch });
                botaoFiltros.current?.focus({ preventScroll: true });
              }}
            >
              <span>{title}</span>
              <Icone nome="x" tamanho={12} />
            </button>
          ))}
          {ativos.length > 2 && (
            <button
              type="button"
              aria-label={`Ver mais ${ativos.length - 2} filtros`}
              title={ativos
                .slice(2)
                .map((i) => i.rotulo)
                .join(" · ")}
              className="wf-expand"
              onClick={abrir}
            >
              +{ativos.length - 2}
            </button>
          )}
          <button
            type="button"
            className="wf-clear"
            onClick={() => {
              aplicar(padrao);
              botaoFiltros.current?.focus({ preventScroll: true });
            }}
          >
            Limpar
          </button>
        </fieldset>
      )}
      {aberto && <PainelFiltros props={props} fechar={() => setAberto(false)} botaoFiltros={botaoFiltros} />}
    </header>
  );
}
