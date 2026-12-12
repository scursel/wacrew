"use client";

import { useEffect, useState } from "react";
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

/**
 * Etiquetas do cliente (editáveis): dono usa o dado do painel; a equipe
 * busca na rota dela. Falha ao carregar aparece em vez de abrir vazio
 * (salvar por cima de uma lista que não carregou apagaria as etiquetas).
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
  const [etiquetas, setEtiquetas] = useState<string[]>(etiquetasIniciais);
  const [conhecidas, setConhecidas] = useState<string[]>(conhecidasIniciais);
  const [editando, setEditando] = useState(false);
  const [erroCarga, setErroCarga] = useState<string | null>(null);

  useEffect(() => {
    setEtiquetas(etiquetasIniciais);
    setConhecidas(conhecidasIniciais);
  }, [slug, etiquetasIniciais, conhecidasIniciais]);

  useEffect(() => {
    if (!atendimento) return;
    let alive = true;
    fetch(`/api/atendimento/etiquetas?slug=${encodeURIComponent(slug)}`, { cache: "no-store" })
      .then(async (r) => {
        if (!r.ok) throw new Error("etiquetas indisponíveis");
        return (await r.json()) as { etiquetas?: string[]; conhecidas?: string[] };
      })
      .then((res) => {
        if (!alive) return;
        setErroCarga(null);
        if (Array.isArray(res.etiquetas)) setEtiquetas(res.etiquetas);
        if (Array.isArray(res.conhecidas)) setConhecidas(res.conhecidas);
      })
      .catch(() => {
        if (alive) setErroCarga("Não foi possível carregar as etiquetas deste cliente.");
      });
    return () => {
      alive = false;
    };
  }, [atendimento, slug]);

  return (
    <div className="relative flex flex-wrap items-center gap-1">
      {erroCarga && (
        <p role="alert" className="w-full text-[12px] text-danger">
          {erroCarga}
        </p>
      )}
      {etiquetas.map((e) => (
        <Etiqueta key={e} nome={e} />
      ))}
      <button
        type="button"
        onClick={() => setEditando((v) => !v)}
        aria-expanded={editando}
        className="inline-flex h-[22px] items-center gap-1 rounded-full border border-dashed border-line-2 px-2 text-[12px] text-fg-faint transition-colors hover:border-fg-mute hover:text-fg max-[860px]:h-10 max-[860px]:px-3"
      >
        <Icone nome="plus" tamanho={12} />
        {etiquetas.length === 0 ? "Etiqueta" : <span className="sr-only">Editar etiquetas</span>}
      </button>
      {editando && (
        <EditorEtiquetas
          slug={slug}
          atuais={etiquetas}
          conhecidas={conhecidas}
          modoAtendimento={atendimento}
          onSalvo={(lista) => {
            setEtiquetas(lista);
            onEtiquetas?.();
          }}
          onFechar={() => setEditando(false)}
        />
      )}
    </div>
  );
}
