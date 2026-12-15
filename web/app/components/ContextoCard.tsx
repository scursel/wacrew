"use client";

import { useEffect, useRef, useState } from "react";
import type { PainelCliente } from "@/lib/caixa";
import { EditorEtiquetas } from "./Etiqueta";
import { useRotas } from "./RotasPainel";
import { Avatar, Etiqueta, Icone } from "./ui";

/**
 * Topo do painel do cliente: quem é e desde quando. As etiquetas vivem em
 * `EtiquetasDoCliente`, renderizadas como seção própria na ordem de
 * atendimento (serviço atual → etiquetas → notas).
 */
export function ContextoCard({ dados }: { dados: PainelCliente }) {
  const rotas = useRotas();
  return (
    <div className="flex items-center gap-3 border-b border-line p-5">
      <Avatar nome={dados.nome} tipo={dados.tipo} fotoUrl={dados.avatarPath ? rotas.midia(dados.avatarPath) : null} tamanho="md" ampliavel />
      <div className="min-w-0">
        <b className="block truncate text-[15px] font-semibold leading-snug text-fg">{dados.nome}</b>
        <small className="block text-[12.5px] text-fg-faint">{dados.desde ?? (dados.tipo === "dm" ? "conversa direta" : "grupo")}</small>
      </div>
    </div>
  );
}

type CargaEquipe = "idle" | "carregando" | "pronta" | "erro";

/**
 * Etiquetas do cliente (editáveis): dono usa o dado do painel; a equipe
 * busca na rota dela. A carga da equipe fica separada das props iniciais do
 * dono — re-render (ex.: expandir Mídia) não zera a lista já lida. Edição
 * só após leitura válida; falha de carga aparece em vez de abrir vazio.
 */
export function EtiquetasDoCliente({
  slug,
  etiquetasIniciais,
  conhecidasIniciais,
  onEtiquetas,
}: {
  slug: string;
  etiquetasIniciais: string[];
  conhecidasIniciais: string[];
  onEtiquetas?: () => void;
}) {
  const rotas = useRotas();
  const atendimento = rotas.modo === "atendimento";
  const [etiquetasDono, setEtiquetasDono] = useState<string[]>(etiquetasIniciais);
  const [conhecidasDono, setConhecidasDono] = useState<string[]>(conhecidasIniciais);
  const [etiquetasEquipe, setEtiquetasEquipe] = useState<string[]>([]);
  const [conhecidasEquipe, setConhecidasEquipe] = useState<string[]>([]);
  const [cargaEquipe, setCargaEquipe] = useState<CargaEquipe>("idle");
  const [editando, setEditando] = useState(false);
  const [erroCarga, setErroCarga] = useState<string | null>(null);
  const [erroSalvar, setErroSalvar] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);
  const slugCargaRef = useRef(slug);
  const slugRef = useRef(slug);
  slugRef.current = slug;
  const filaSalvarRef = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    setSalvando(false);
    setErroSalvar(null);
    setEditando(false);
  }, [slug]);

  // Dono: props do painel. Equipe: não misturar com o estado carregado.
  useEffect(() => {
    if (atendimento) return;
    setEtiquetasDono(etiquetasIniciais);
    setConhecidasDono(conhecidasIniciais);
  }, [atendimento, slug, etiquetasIniciais, conhecidasIniciais]);

  useEffect(() => {
    if (!atendimento) {
      setCargaEquipe("idle");
      setErroCarga(null);
      return;
    }
    let alive = true;
    slugCargaRef.current = slug;
    setCargaEquipe("carregando");
    setErroCarga(null);
    setErroSalvar(null);
    setEditando(false);
    fetch(`/api/atendimento/etiquetas?slug=${encodeURIComponent(slug)}`, { cache: "no-store" })
      .then(async (r) => {
        if (!r.ok) throw new Error("etiquetas indisponíveis");
        return (await r.json()) as { etiquetas?: string[]; conhecidas?: string[] };
      })
      .then((res) => {
        if (!alive || slugCargaRef.current !== slug) return;
        setErroCarga(null);
        setEtiquetasEquipe(Array.isArray(res.etiquetas) ? res.etiquetas : []);
        setConhecidasEquipe(Array.isArray(res.conhecidas) ? res.conhecidas : []);
        setCargaEquipe("pronta");
      })
      .catch(() => {
        if (!alive || slugCargaRef.current !== slug) return;
        setErroCarga("Não foi possível carregar as etiquetas deste cliente.");
        setCargaEquipe("erro");
      });
    return () => {
      alive = false;
    };
  }, [atendimento, slug]);

  const etiquetas = atendimento ? etiquetasEquipe : etiquetasDono;
  const conhecidas = atendimento ? conhecidasEquipe : conhecidasDono;
  const podeEditar = !atendimento || cargaEquipe === "pronta";
  const etiquetasRef = useRef(etiquetas);
  etiquetasRef.current = etiquetas;

  function removerEtiqueta(nome: string) {
    if (!podeEditar || salvando) return;
    const slugAlvo = slug;
    const anterior = etiquetasRef.current;
    const proxima = anterior.filter((x) => x !== nome);
    if (proxima.length === anterior.length) return;
    const atualizar = (lista: string[]) => {
      if (atendimento) setEtiquetasEquipe(lista);
      else setEtiquetasDono(lista);
    };
    setEditando(false);
    setErroSalvar(null);
    setSalvando(true);
    etiquetasRef.current = proxima;
    atualizar(proxima);
    const url = atendimento ? "/api/atendimento/etiquetas" : "/api/triage";
    const body = atendimento ? { slug: slugAlvo, etiquetas: proxima } : { action: "etiquetas", slug: slugAlvo, value: proxima };
    filaSalvarRef.current = filaSalvarRef.current
      .catch(() => undefined)
      .then(async () => {
        try {
          const res = await fetch(url, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
          });
          if (!res.ok) throw new Error("falha ao remover etiqueta");
          onEtiquetas?.();
        } catch {
          if (slugRef.current === slugAlvo) {
            etiquetasRef.current = anterior;
            atualizar(anterior);
            setErroSalvar("Não foi possível remover a etiqueta. Tente de novo.");
          }
        } finally {
          if (slugRef.current === slugAlvo) setSalvando(false);
        }
      });
  }

  return (
    <div className="relative flex flex-wrap items-center gap-1">
      {erroCarga && (
        <p role="alert" className="w-full text-[12px] text-danger">
          {erroCarga}
        </p>
      )}
      {erroSalvar && (
        <p role="alert" className="w-full text-[12px] text-danger">
          {erroSalvar}
        </p>
      )}
      {atendimento && cargaEquipe === "carregando" && (
        <p className="w-full text-[12px] text-fg-faint">Carregando etiquetas…</p>
      )}
      {etiquetas.map((e) => (
        <Etiqueta
          key={e}
          nome={e}
          onRemover={podeEditar ? () => removerEtiqueta(e) : undefined}
          removerDesabilitado={salvando}
        />
      ))}
      <button
        type="button"
        onClick={() => podeEditar && !salvando && setEditando((v) => !v)}
        aria-expanded={editando}
        disabled={!podeEditar || salvando}
        className="inline-flex h-[22px] items-center gap-1 rounded-full border border-dashed border-line-2 px-2 text-[12px] text-fg-faint transition-colors hover:border-fg-mute hover:text-fg max-[860px]:h-10 max-[860px]:px-3 disabled:cursor-not-allowed disabled:opacity-50"
      >
        <Icone nome="plus" tamanho={12} />
        {etiquetas.length === 0 ? "Etiqueta" : <span className="sr-only">Editar etiquetas</span>}
      </button>
      {editando && podeEditar && (
        <EditorEtiquetas
          slug={slug}
          atuais={etiquetas}
          conhecidas={conhecidas}
          modoAtendimento={atendimento}
          onSalvo={(lista) => {
            setErroSalvar(null);
            if (atendimento) setEtiquetasEquipe(lista);
            else setEtiquetasDono(lista);
            onEtiquetas?.();
          }}
          onFechar={() => setEditando(false)}
        />
      )}
    </div>
  );
}
