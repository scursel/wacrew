"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { ResultadoBuscaMensagem, ResultadoBuscaVeiculo } from "@/lib/busca-mensagens";
import type { GroupSummary } from "@/lib/data";
import { casaBusca } from "@/lib/busca";
import { Kbd } from "./ui/Kbd";

type Cmd = { id: string; label: string; hint?: string; section: string; run: () => void };

/** Command palette estilo Raycast (⌘K) — pular de grupo, buscar mensagens / rodar ação, teclado-first. */
export function CommandPalette({ groups }: { groups: GroupSummary[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [msgHits, setMsgHits] = useState<ResultadoBuscaMensagem[]>([]);
  const [veiculoHits, setVeiculoHits] = useState<ResultadoBuscaVeiculo[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);
  const activeRef = useRef<HTMLButtonElement>(null);
  const uid = useId();
  const listboxId = `${uid}-lista`;
  const optionId = (cmdId: string) => `${uid}-op-${cmdId}`;
  // false quando um comando navega: nesse caso o foco é de quem o comando levar, não do disparador.
  const devolverFoco = useRef(true);

  const commands = useMemo<Cmd[]>(() => {
    const go = (path: string) => () => {
      devolverFoco.current = false;
      setOpen(false);
      router.push(path);
    };
    return [
      { id: "hoje", label: "Hoje", section: "Ir para", run: go("/") },
      { id: "inbox", label: "Caixa de entrada", section: "Ir para", run: go("/inbox") },
      { id: "clientes", label: "Clientes", section: "Ir para", run: go("/clientes") },
      { id: "escritorio", label: "Escritório", section: "Ir para", run: go("/escritorio") },
      { id: "agenda", label: "Agenda", section: "Ir para", run: go("/agenda") },
      { id: "painel", label: "Painel", section: "Ir para", run: go("/dashboard") },
      { id: "equipe", label: "Equipe", section: "Ir para", run: go("/equipe") },
      { id: "contatos", label: "Contatos", section: "Ir para", run: go("/novo?modo=contato") },
      { id: "config", label: "Configurações", section: "Ir para", run: go("/config") },
      { id: "novo", label: "Nova conversa", section: "Ações", run: go("/novo") },
      ...groups.map((g) => ({
        id: `g-${g.slug}`,
        label: g.name,
        hint: `${g.messageCount} msg`,
        section: "Ir para grupo",
        run: go(`/g/${g.slug}`),
      })),
    ];
  }, [groups, router]);

  useEffect(() => {
    const q = query.trim();
    if (!open || q.length < 2) {
      setMsgHits([]);
      setVeiculoHits([]);
      return;
    }
    const ac = new AbortController();
    const timer = setTimeout(() => {
      fetch(`/api/busca?q=${encodeURIComponent(q)}&limit=8`, { signal: ac.signal })
        .then((r) => (r.ok ? r.json() : null))
        .then((d: { resultados?: ResultadoBuscaMensagem[]; veiculos?: ResultadoBuscaVeiculo[] } | null) => {
          if (d?.resultados) setMsgHits(d.resultados);
          setVeiculoHits(d?.veiculos ?? []);
        })
        .catch(() => {});
    }, 180);
    return () => {
      clearTimeout(timer);
      ac.abort();
    };
  }, [open, query]);

  const filtered = useMemo(() => {
    const q = query.trim();
    const base = q ? commands.filter((c) => casaBusca(c.label, q)) : commands;
    if (q.length < 2 || (msgHits.length === 0 && veiculoHits.length === 0)) return base;
    const go = (path: string) => () => {
      devolverFoco.current = false;
      setOpen(false);
      router.push(path);
    };
    const veiculoCmds: Cmd[] = veiculoHits.map((v) => ({
      id: `v-${v.id}-${v.placa}`,
      label: `Veículo ${v.placa} — ${v.nome}`,
      hint: v.modelo,
      section: "Veículos",
      run: go(`/g/${v.slug}`),
    }));
    const msgCmds: Cmd[] = msgHits.map((m) => ({
      id: `m-${m.slug}-${m.id}`,
      label: `${m.groupName}: ${m.trecho}`,
      hint: m.source === "transcricao" ? "transcrição" : m.senderName,
      section: "Mensagens",
      run: () => {
        setOpen(false);
        router.push(`/g/${m.slug}?msg=${encodeURIComponent(m.id)}`);
      },
    }));
    return [...base, ...veiculoCmds, ...msgCmds];
  }, [commands, query, msgHits, veiculoHits, router]);

  const sections = useMemo(() => [...new Set(filtered.map((c) => c.section))], [filtered]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((o) => !o);
      } else if (e.key === "Escape") {
        setOpen(false);
      }
    };
    // Affordance visível (botão ⌘K na sidebar) abre via evento — sem prop drilling
    // já que a paleta é montada no layout, separada da Sidebar.
    const onOpen = () => setOpen(true);
    window.addEventListener("keydown", onKey);
    window.addEventListener("cmdk:open", onOpen);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("cmdk:open", onOpen);
    };
  }, []);

  useEffect(() => {
    if (open) {
      // Guarda quem tinha o foco antes de abrir e devolve ao fechar (Esc, clique fora, comando).
      const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      devolverFoco.current = true;
      setQuery("");
      setActive(0);
      requestAnimationFrame(() => inputRef.current?.focus());
      return () => {
        if (devolverFoco.current && opener?.isConnected) opener.focus();
      };
    }
  }, [open]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: re-clampa quando a lista muda
  useEffect(() => {
    setActive((a) => Math.min(a, Math.max(0, filtered.length - 1)));
  }, [filtered.length]);

  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: "nearest" });
  }, [active]);

  if (!open) return null;

  function onKeyDown(e: React.KeyboardEvent) {
    // IME: o Enter que confirma uma composição não executa o comando.
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((a) => Math.min(a + 1, filtered.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(a - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      filtered[active]?.run();
    }
  }

  return (
    <div
      className="overlay-in fixed inset-0 z-50 flex items-start justify-center bg-scrim p-4 pt-[12vh] backdrop-blur-[2px]"
      onClick={() => setOpen(false)}
      role="presentation"
    >
      <div
        className="pop-in w-full max-w-xl overflow-hidden rounded-[14px] border border-line bg-surface [box-shadow:var(--float)]"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="Paleta de comandos"
      >
        <div className="flex items-center gap-2.5 border-b border-line px-4">
          <svg
            xmlns="http://www.w3.org/2000/svg"
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="shrink-0 text-fg-faint"
            aria-hidden
          >
            <circle cx="11" cy="11" r="8" />
            <path d="m21 21-4.3-4.3" />
          </svg>
          <input
            ref={inputRef}
            role="combobox"
            aria-label="Buscar grupo ou ação"
            aria-autocomplete="list"
            aria-expanded={true}
            aria-controls={listboxId}
            aria-activedescendant={
              filtered[active] ? optionId(filtered[active].id) : undefined
            }
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActive(0);
            }}
            onKeyDown={onKeyDown}
            placeholder="Buscar grupo ou ação…"
            className="w-full bg-transparent py-3.5 text-sm text-fg placeholder:text-fg-faint focus:outline-none max-[860px]:text-[16px]"
          />
          <Kbd>esc</Kbd>
        </div>

        <div id={listboxId} role="listbox" aria-label="Comandos" className="max-h-[52vh] overflow-y-auto p-1.5">
          {filtered.length === 0 ? (
            <p className="mono px-3 py-8 text-center text-xs text-fg-faint">nada encontrado</p>
          ) : (
            sections.map((section) => (
              <div key={section} role="group" aria-label={section}>
                <div className="px-2.5 pt-2 pb-1 text-[12px] text-fg-faint font-medium first-letter:uppercase" aria-hidden>
                  {section}
                </div>
                {filtered
                  .filter((c) => c.section === section)
                  .map((c) => {
                    const idx = filtered.indexOf(c);
                    const isActive = idx === active;
                    return (
                      <button
                        key={c.id}
                        id={optionId(c.id)}
                        role="option"
                        aria-selected={isActive}
                        ref={isActive ? activeRef : null}
                        type="button"
                        onMouseMove={() => setActive(idx)}
                        onClick={() => c.run()}
                        className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm transition-colors max-[860px]:min-h-10 ${
                          isActive ? "bg-accent/12" : "hover:bg-surface-2"
                        }`}
                      >
                        <span className={`truncate ${isActive ? "text-accent" : "text-fg/85"}`}>
                          {c.label}
                        </span>
                        {c.hint && (
                          <span className="mono ml-auto shrink-0 text-[10px] text-fg-faint">
                            {c.hint}
                          </span>
                        )}
                      </button>
                    );
                  })}
              </div>
            ))
          )}
        </div>

        <div className="flex items-center justify-between border-t border-line px-3 py-2">
          <div className="flex items-center gap-1.5 text-[10px] text-fg-faint">
            <Kbd>↑</Kbd>
            <Kbd>↓</Kbd>
            <span>navegar</span>
            <Kbd>↵</Kbd>
            <span>abrir</span>
          </div>
        </div>
      </div>
    </div>
  );
}
