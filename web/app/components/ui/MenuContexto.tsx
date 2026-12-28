"use client";

import { Fragment, type KeyboardEvent, type MouseEvent, type ReactNode, useLayoutEffect, useRef } from "react";
import { Icone, type NomeIcone } from "./Icone";
import "./menu-contexto.css";

export interface AncoraMenu {
  botao: HTMLButtonElement;
  x?: number;
  y?: number;
}
export type AbrirMenu = (ancora: AncoraMenu) => void;

/** O link da fila identifica a conversa. Links da mensagem, mídia e texto selecionado continuam nativos. */
export function eventosMenu(abrir: AbrirMenu, linha = false) {
  function ativar(e: MouseEvent<HTMLElement> | KeyboardEvent<HTMLElement>) {
    if (e.defaultPrevented || !(e.target instanceof Element)) return;
    if (e.target.closest("input,textarea,select,[contenteditable=true],audio,video,dialog,button:not(.wc-more)")) return;
    if (!linha && e.target.closest("a,img")) return;
    const mouse = "clientX" in e;
    if (mouse && (e.shiftKey || window.getSelection()?.isCollapsed === false)) return;
    const botao = e.currentTarget.querySelector<HTMLButtonElement>("button.wc-more");
    if (!botao) return;
    e.preventDefault();
    e.stopPropagation();
    abrir(mouse && (e.clientX || e.clientY) ? { botao, x: e.clientX, y: e.clientY } : { botao });
  }
  return {
    onContextMenu: ativar,
    onKeyDown(e: KeyboardEvent<HTMLElement>) {
      if (e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey)) ativar(e);
    },
  };
}

export function BotaoOpcoes({
  variante,
  rotulo,
  abrir,
  slug,
}: {
  variante: "row" | "top" | "msg";
  rotulo: string;
  abrir: AbrirMenu;
  slug?: string;
}) {
  return (
    <button
      type="button"
      className={`wc-more wc-${variante}`}
      aria-haspopup="menu"
      aria-expanded="false"
      data-menu={slug}
      aria-label={rotulo}
      title={variante === "msg" ? "Ações da mensagem" : "Opções da conversa"}
      onClick={(e) => abrir({ botao: e.currentTarget })}
    >
      <span aria-hidden>⋯</span>
    </button>
  );
}

export interface OpcaoMenu {
  rotulo: string;
  icone: NomeIcone;
  executar: () => void;
  perigo?: boolean;
  separar?: boolean;
}

function posicionar(dialogo: HTMLDialogElement, { botao, x, y }: AncoraMenu) {
  const margem = 8;
  const gatilho = botao.getBoundingClientRect();
  const alvo = botao.parentElement?.getBoundingClientRect() ?? gatilho;
  const coluna = botao.closest("section")?.getBoundingClientRect();
  const w = dialogo.offsetWidth;
  const h = dialogo.offsetHeight;
  const abaixo = alvo.bottom + 5;
  const acima = alvo.top - h - 5;
  let left = x === undefined ? gatilho.right - w : x - 18;
  if (coluna && coluna.width >= w + 24) left = Math.max(coluna.left + 12, Math.min(coluna.right - w - 12, left));
  let top = abaixo;
  if (abaixo + h + margem > innerHeight) {
    top = acima;
    if (acima < margem) {
      top = (y ?? gatilho.top) - h / 2;
      if (alvo.right + w + 13 <= innerWidth) left = alvo.right + 5;
      else if (alvo.left - w - 5 >= margem) left = alvo.left - w - 5;
    }
  }
  dialogo.style.left = `${Math.max(margem, Math.min(innerWidth - w - margem, left))}px`;
  dialogo.style.top = `${Math.max(margem, Math.min(innerHeight - h - margem, top))}px`;
}

export function MenuContexto({
  ancora,
  titulo,
  trecho,
  opcoes,
  fechar,
  reacoes,
  reagir,
}: {
  ancora: AncoraMenu;
  titulo: string;
  trecho?: string;
  opcoes: OpcaoMenu[];
  fechar: () => void;
  reacoes?: readonly string[];
  reagir?: (emoji: string) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const d = ref.current;
    if (!d) return;
    const { botao } = ancora;
    d.showModal();
    botao.setAttribute("aria-expanded", "true");
    const ajustar = () => posicionar(d, ancora);
    ajustar();
    d.querySelector<HTMLButtonElement>(".wc-item")?.focus({ preventScroll: true });
    window.addEventListener("resize", ajustar);
    return () => {
      window.removeEventListener("resize", ajustar);
      d.close();
      botao.setAttribute("aria-expanded", "false");
      if (botao.isConnected) botao.focus({ preventScroll: true });
    };
  }, [ancora]);

  function tecla(e: KeyboardEvent<HTMLDialogElement>) {
    e.stopPropagation();
    if (e.key === "Tab") {
      // Fecha antes do Tab nativo para avançar a partir dos três pontos.
      e.currentTarget.close();
      ancora.botao.focus({ preventScroll: true });
      fechar();
      return;
    }
    const itens = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')).filter(
      (b) => b.offsetWidth,
    );
    const atual = itens.indexOf(document.activeElement as HTMLButtonElement);
    const indices: Record<string, number> = {
      ArrowDown: atual + 1,
      ArrowRight: atual + 1,
      ArrowUp: atual - 1,
      ArrowLeft: atual - 1,
      Home: 0,
      End: itens.length - 1,
    };
    const destino = indices[e.key];
    if (destino === undefined || !itens.length) return;
    e.preventDefault();
    itens[(destino + itens.length) % itens.length].focus();
  }

  return (
    <dialog
      ref={ref}
      aria-label={titulo}
      className="wc-popup"
      onKeyDown={tecla}
      onCancel={(e) => {
        e.preventDefault();
        fechar();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) fechar();
      }}
    >
      <div role="menu" aria-label={titulo} className="wc-pop-body">
        <div className="wc-cap">
          <span>
            {titulo}
            {trecho && <small>{trecho}</small>}
          </span>
          <button
            type="button"
            role="menuitem"
            tabIndex={-1}
            aria-label="Fechar menu"
            className="wc-close"
            onClick={fechar}
          >
            <Icone nome="x" />
          </button>
        </div>
        {reacoes && reagir && (
          <div className="wc-react">
            {reacoes.map((emoji) => (
              <button
                type="button"
                key={emoji}
                role="menuitem"
                tabIndex={-1}
                aria-label={`Reagir com ${emoji}`}
                onClick={() => reagir(emoji)}
              >
                {emoji}
              </button>
            ))}
          </div>
        )}
        {opcoes.map((op) => (
          <Fragment key={op.rotulo}>
            {op.separar && <hr />}
            <button
              type="button"
              role="menuitem"
              tabIndex={-1}
              className={op.perigo ? "wc-item danger" : "wc-item"}
              onClick={op.executar}
            >
              <Icone nome={op.icone} tamanho={16} />
              {op.rotulo}
            </button>
          </Fragment>
        ))}
      </div>
    </dialog>
  );
}

/** Confirmações nativas não ficam presas ao recorte da coluna ou à rolagem da fila. */
export function DialogoCaixa({
  titulo,
  fechar,
  ocupado = false,
  children,
}: {
  titulo: string;
  fechar: () => void;
  ocupado?: boolean;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const d = ref.current;
    if (!d) return;
    d.showModal();
    return () => d.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className="wc-modal"
      aria-label={titulo}
      onKeyDown={(e) => e.stopPropagation()}
      onCancel={(e) => {
        e.preventDefault();
        if (!ocupado) fechar();
      }}
      onClick={(e) => {
        if (!ocupado && e.target === e.currentTarget) fechar();
      }}
    >
      <div>
        <div className="wc-head">
          <h2>{titulo}</h2>
          <button type="button" disabled={ocupado} className="wc-close" aria-label="Fechar" onClick={fechar}>
            <Icone nome="x" />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}
