"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { fracaoAnel, nivelEspera } from "@/lib/aparencia";
import { type AguardandoOk, type DadosFila, type EntregaViva, type FiltroTipoConversa, type OrdenacaoFila, type SecaoFila, type VistaFila, montarFila, vistaSalva } from "@/lib/caixa";
import {
  aplicarAlteracoes,
  confirmacoesDeAtribuicao,
  confirmacoesDeVisto,
  conjuntoDePendentes,
  deveAplicarSnapshotFila,
  mesclarSnapshotFila,
  pendentesNovos,
} from "@/lib/caixa-atualizacao";
import { ErroAtribuicao, erroDaRespostaAtribuicao } from "@/lib/equipe/erro-atribuicao";
import { checarSessao, useRotas } from "../RotasPainel";
import { useTempoReal } from "../TempoRealProvider";
import { Button, Segmentado, Select, cn, Icone } from "../ui";
import { useCaixaConfirmacao } from "./contexto-caixa";
import { InboxItem } from "./InboxItem";

export type DadosCaixa = DadosFila;

const CHAVE_VISTA = "wac-caixa-vista";
const CHAVE_LINHA = "wac-caixa-linha";
const CIRCUNFERENCIA = 2 * Math.PI * 6;
const COR_NIVEL = { neutro: "text-ok", atencao: "text-warn", urgente: "text-danger" } as const;
const PAGE_SIZE = 80;


/** Anel da seção "Esperando você": a cor e o preenchimento seguem a espera mais antiga. */
function AnelSecao({ ms }: { ms: number }) {
  const fracao = fracaoAnel(ms);
  return (
    <svg viewBox="0 0 16 16" className={cn("h-3.5 w-3.5 shrink-0 overflow-visible", COR_NIVEL[nivelEspera(ms)])} fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <circle cx="8" cy="8" r="6" opacity="0.22" />
      {fracao < 1 ? (
        <circle cx="8" cy="8" r="6" strokeLinecap="round" strokeDasharray={`${Math.max(2, fracao * CIRCUNFERENCIA).toFixed(1)} 99`} transform="rotate(-90 8 8)" />
      ) : (
        <>
          <circle cx="8" cy="8" r="6" />
          <circle cx="8" cy="8" r="2.6" fill="currentColor" stroke="none" />
        </>
      )}
    </svg>
  );
}

const ICONE_SECAO = { ia: "spark", paradas: "clock", fixadas: "pin", conversas: "chat", arquivadas: "archive" } as const;

function CabecalhoSecao({
  secao,
  agoraMs,
  onAlternar,
}: {
  secao: SecaoFila;
  agoraMs: number;
  onAlternar?: () => void;
}) {
  const desde = secao.linhas.map((l) => (l.esperaDesde ? Date.parse(l.esperaDesde) : Number.NaN)).filter(Number.isFinite);
  const maiorEspera = desde.length ? Math.max(0, agoraMs - Math.min(...desde)) : 0;
  // A régua da espera por extenso, no title da seção: quantos em cada faixa.
  const faixas = { urgente: 0, atencao: 0, neutro: 0 };
  for (const d of desde) faixas[nivelEspera(agoraMs - d)] += 1;
  const regua =
    secao.id === "esperando" && desde.length > 0
      ? [
          faixas.urgente && `${faixas.urgente} há mais de 4 h`,
          faixas.atencao && `${faixas.atencao} entre 30 min e 4 h`,
          faixas.neutro && `${faixas.neutro} há menos de 30 min`,
        ]
          .filter(Boolean)
          .join(", ")
      : undefined;
  const conteudo = (
    <>
      {secao.id === "esperando" ? (
        <AnelSecao ms={maiorEspera} />
      ) : (
        <Icone nome={ICONE_SECAO[secao.id]} tamanho={14} className={secao.id === "ia" ? "text-id-ia" : "text-fg-faint"} />
      )}
      {secao.titulo}
      <span className="font-mono font-medium tabular-nums text-fg-faint">{secao.total}</span>
      {onAlternar && (
        <Icone nome="chev-d" tamanho={14} className={cn("ml-auto text-fg-faint transition-transform motion-reduce:transition-none", secao.recolhida && "-rotate-90")} />
      )}
    </>
  );
  const cls =
    "sticky top-0 z-[1] flex h-8 w-full items-center gap-2 border-b border-line bg-surface-2 px-5 text-left text-[12px] font-semibold text-fg-dim max-[860px]:h-10 max-[860px]:px-4";
  return onAlternar ? (
    <button type="button" aria-expanded={!secao.recolhida} onClick={onAlternar} className={cn(cls, "hover:text-fg")}>
      {conteudo}
    </button>
  ) : (
    <div className={cls} title={regua}>
      {conteudo}
      {regua && <span className="sr-only">: {regua}</span>}
    </div>
  );
}

function Vazio({ titulo, children }: { titulo: string; children?: ReactNode }) {
  return (
    <div className="px-6 py-12 text-center">
      <p className="text-[14px] font-semibold text-fg">{titulo}</p>
      {children && <div className="mx-auto mt-1.5 max-w-[34ch] text-[13px] leading-relaxed text-fg-faint">{children}</div>}
    </div>
  );
}

/**
 * A fila da Caixa: a lista de conversas que saiu da casca. Vistas Fila, Esperando,
 * Departamento (com seletor quando há mais de um), Minhas, Com a IA (só o dono) e
 * Todas; filtro por nome ou etiqueta e seções. Os dados de espera chegam do
 * servidor (atualizados a cada 20 s); o que a IA está fazendo vem da fila de
 * envio a cada 10 s.
 */
export function ListaConversas({ dados, aviso, className }: { dados: DadosCaixa; aviso?: ReactNode; className?: string }) {
  const rotas = useRotas();
  const dono = rotas.modo === "dono";
  const pathname = usePathname();
  const [vista, setVista] = useState<VistaFila>("esperando");
  /** Linha de WhatsApp escolhida (multi-linha); 'todas' = sem filtro. */
  const [linhaSel, setLinhaSel] = useState<string>("todas");
  /** Departamento escolhido no seletor ("" = os da pessoa, ou o primeiro, para o dono). */
  const [depto, setDepto] = useState("");
  const [filtro, setFiltro] = useState("");
  const [tipoFiltro, setTipoFiltro] = useState<FiltroTipoConversa>("todos");
  const [ordenacao, setOrdenacao] = useState<OrdenacaoFila>("recente");
  const [etiquetasSel, setEtiquetasSel] = useState<string[]>([]);
  const [limiteRender, setLimiteRender] = useState(PAGE_SIZE);
  const [modoBulk, setModoBulk] = useState(false);
  const [selecionadas, setSelecionadas] = useState<Set<string>>(new Set());
  const [bulkTag, setBulkTag] = useState("");
  const [bulkOcupado, setBulkOcupado] = useState(false);
  const [arquivadasAbertas, setArquivadasAbertas] = useState(false);
  const [paradasAbertas, setParadasAbertas] = useState(false);
  // Os dados chegam do servidor na montagem (e quando a página se refaz) e depois pela rota leve da fila.
  // O snapshot bruto é guardado como veio; o overlay confirmado (contexto da Caixa) é aplicado por
  // cima na leitura — props RSC atrasadas nunca desfazem um visto/resolver já confirmado (O3).
  const caixaCtx = useCaixaConfirmacao();
  const overlays = caixaCtx?.overlays ?? {};
  const [bruto, setBruto] = useState(dados);
  useEffect(() => {
    setBruto((prev) => mesclarSnapshotFila(prev, dados));
  }, [dados]);
  const aplicacao = useMemo(() => aplicarAlteracoes(bruto, overlays), [bruto, overlays]);
  const atuais = aplicacao.dados;
  const incorporadasChave = aplicacao.incorporadas.join(",");
  useEffect(() => {
    if (!caixaCtx || aplicacao.incorporadas.length === 0) return;
    const combinacao: Record<string, number> = {};
    for (const chave of aplicacao.incorporadas) {
      const alt = overlays[chave];
      if (alt) combinacao[chave] = alt.confirmadoEmMs;
    }
    caixaCtx.aposentar(combinacao);
    // incorporadasChave muda junto das incorporadas; overlays é o contexto do cálculo.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [incorporadasChave]);
  const [ia, setIa] = useState({ entregas: dados.entregas, aguardandoOk: dados.aguardandoOk });
  const [agora, setAgora] = useState(dados.geradoEm);
  const tempoReal = useTempoReal();

  // Departamentos que o seletor oferece: o dono vê todos; o atendente, só os seus.
  const opcoesDepto = useMemo(() => {
    const meus = new Set(atuais.meusDepartamentos);
    return dono ? atuais.departamentos : atuais.departamentos.filter((d) => meus.has(d.id));
  }, [atuais.departamentos, atuais.meusDepartamentos, dono]);
  // O dono sempre tem um departamento escolhido (não há "todos os meus"); o atendente, "" = todos os seus.
  const deptoAtivo = opcoesDepto.some((d) => d.id === depto) ? depto : dono ? (opcoesDepto[0]?.id ?? "") : "";

  useEffect(() => {
    try {
      const v = vistaSalva(window.localStorage.getItem(CHAVE_VISTA), dono);
      if (v) setVista(v);
    } catch {
      /* sem armazenamento: começa em Esperando */
    }
  }, [dono]);

  useEffect(() => {
    try {
      const v = window.localStorage.getItem(CHAVE_LINHA);
      if (v && (v === "todas" || dados.linhas?.some((l) => l.id === v))) setLinhaSel(v);
    } catch {
      /* sem armazenamento: todas as linhas */
    }
    // Só na montagem: a lista inicial (prop) já traz as linhas da instalação.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const mudarVista = useCallback((v: VistaFila) => {
    setVista(v);
    try {
      window.localStorage.setItem(CHAVE_VISTA, v);
    } catch {
      /* vale só nesta aba */
    }
  }, []);

  // O anel de espera anda sozinho.
  useEffect(() => {
    setAgora(Date.now());
    const id = setInterval(() => setAgora(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);

  // A sugestão de departamento da IA nasce de um POST explícito (o GET da fila só
  // lê), e só quando ENTRA pendente novo (O8 corrigido): mera remoção da espera
  // (resolver tirou a conversa) não dispara — o POST reconstruiria a espera no
  // servidor (buildInbox completo) bem no caminho do próximo clique. Falha não
  // marca o conjunto, então a próxima atualização tenta de novo; pedido feito
  // durante um disparo em voo fica guardado e roda quando ele termina.
  const conjuntoDisparadoRef = useRef<Set<string> | null>(null);
  const classificacaoEmVooRef = useRef(false);
  const pendenteClassificacaoRef = useRef<DadosFila["esperando"] | null>(null);
  const dispararClassificacao = useCallback(
    (esperando: DadosFila["esperando"]) => {
      const ja = conjuntoDisparadoRef.current;
      if (ja && pendentesNovos(esperando, ja).length === 0) return;
      if (classificacaoEmVooRef.current) {
        pendenteClassificacaoRef.current = esperando;
        return;
      }
      classificacaoEmVooRef.current = true;
      const conjunto = conjuntoDePendentes(esperando);
      void fetch(rotas.classificar, { method: "POST" })
        .then((r) => {
          if (r.ok) conjuntoDisparadoRef.current = conjunto;
        })
        .catch(() => {
          /* sem rede: conjunto não marcado, a próxima atualização tenta de novo */
        })
        .finally(() => {
          classificacaoEmVooRef.current = false;
          const pendente = pendenteClassificacaoRef.current;
          pendenteClassificacaoRef.current = null;
          if (pendente) dispararClassificacao(pendente);
        });
    },
    [rotas],
  );
  useEffect(() => {
    dispararClassificacao(atuais.esperando);
  }, [atuais.esperando, dispararClassificacao]);

  // Publica cada snapshot efetivo (overlay já aplicado) para a conversa aberta reconciliar
  // com mudança externa (outra aba/servidor) sem depender de refresh.
  useEffect(() => {
    caixaCtx?.publicarFila(atuais);
  }, [atuais, caixaCtx]);

  // Quem espera e as não lidas: SSE dispara atualização imediata; polling fica só como rede de segurança.
  // Buscas são numeradas e agrupadas (O3/O8): uma em voo absorve os pedidos seguintes
  // (a última atualização nunca se perde — o laço roda de novo se algo chegou no meio)
  // e resposta superada não se aplica.
  const seqBuscaRef = useRef(0);
  const seqAplicadaRef = useRef(0);
  const buscaEmVooRef = useRef<Promise<void> | null>(null);
  const buscaPendenteRef = useRef(false);
  const buscarFila = useCallback((): Promise<void> => {
    if (buscaEmVooRef.current) {
      buscaPendenteRef.current = true;
      return buscaEmVooRef.current;
    }
    const executar = async () => {
      do {
        buscaPendenteRef.current = false;
        const seq = ++seqBuscaRef.current;
        try {
          const res = checarSessao(await fetch(rotas.fila, { cache: "no-store" }), rotas);
          if (!res.ok) continue;
          const d = (await res.json()) as DadosFila;
          if (!deveAplicarSnapshotFila(seq, seqAplicadaRef.current)) continue;
          seqAplicadaRef.current = seq;
          setBruto((prev) => mesclarSnapshotFila(prev, d));
          if (dono) setIa({ entregas: d.entregas, aguardandoOk: d.aguardandoOk });
        } catch {
          /* painel reiniciando: fica o último estado */
        }
      } while (buscaPendenteRef.current);
    };
    const promessa = executar().finally(() => {
      if (buscaEmVooRef.current === promessa) buscaEmVooRef.current = null;
    });
    buscaEmVooRef.current = promessa;
    return promessa;
  }, [rotas, dono]);

  useEffect(() => {
    const intervalo = tempoReal?.ativo ? 60_000 : 20_000;
    const id = setInterval(() => {
      if (document.visibilityState === "visible") void buscarFila();
    }, intervalo);
    return () => clearInterval(id);
  }, [buscarFila, tempoReal?.ativo]);

  const overlaysRef = useRef(overlays);
  overlaysRef.current = overlays;
  useEffect(() => {
    if (!tempoReal) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let timerLento: ReturnType<typeof setTimeout> | null = null;
    const unsub = tempoReal.assinar((ev) => {
      if (ev.tipo !== "message" && ev.tipo !== "entrega" && ev.tipo !== "atribuicao") return;
      // Evento de atribuição da nossa própria confirmação recente: o overlay já
      // reconciliou a fila — o GET completo de 2 MB não entra no caminho do
      // próximo clique; a reconciliação autoritativa fica para daqui a pouco
      // (ou para o polling), sem nunca ser descartada. Evento externo busca já.
      const alt = ev.tipo === "atribuicao" && ev.slug ? overlaysRef.current[ev.slug] : undefined;
      if (alt && Date.now() - alt.confirmadoEmMs < 10_000) {
        // NÃO cancela o timer imediato: um evento externo rápido (mensagem nova)
        // já agendado continua valendo — são reconciliações distintas.
        if (timerLento) clearTimeout(timerLento);
        timerLento = setTimeout(() => void buscarFila(), 3000);
        return;
      }
      if (timerLento) clearTimeout(timerLento);
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => void buscarFila(), 250);
    });
    return () => {
      if (timer) clearTimeout(timer);
      if (timerLento) clearTimeout(timerLento);
      unsub();
    };
  }, [tempoReal, buscarFila]);

  // O que a IA está fazendo muda em segundos (balão a balão): consulta própria.
  useEffect(() => {
    if (!dono) return;
    let vivo = true;
    const buscar = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const res = await fetch("/api/caixa/ia", { cache: "no-store" });
        if (!res.ok) return;
        const d = (await res.json()) as { entregas?: EntregaViva[]; aguardandoOk?: AguardandoOk[] };
        if (vivo) setIa({ entregas: d.entregas ?? [], aguardandoOk: d.aguardandoOk ?? [] });
      } catch {
        /* painel reiniciando: fica o último estado */
      }
    };
    void buscar();
    const id = setInterval(buscar, 10_000);
    return () => {
      vivo = false;
      clearInterval(id);
    };
  }, [dono]);

  const todasEtiquetas = useMemo(
    () => [...new Set(atuais.conversas.flatMap((c) => c.etiquetas))].sort((a, b) => a.localeCompare(b, "pt-BR")),
    [atuais.conversas],
  );

  const contagensExtras = useMemo(() => {
    let naoLidas = 0;
    let adiadas = 0;
    const novasPorSlug = new Set(atuais.esperando.filter((e) => e.temNova).map((e) => e.slug));
    for (const c of atuais.conversas) {
      if (c.naoLidas > 0 || c.markedUnread || novasPorSlug.has(c.slug)) naoLidas += 1;
      if (c.status === "adiada") adiadas += 1;
    }
    return { naoLidas, adiadas };
  }, [atuais.conversas, atuais.esperando]);

  const fila = useMemo(
    () =>
      montarFila(
        {
          esperando: atuais.esperando,
          conversas: atuais.conversas,
          entregas: dono ? ia.entregas : [],
          aguardandoOk: dono ? ia.aguardandoOk : [],
          meusDepartamentos: atuais.meusDepartamentos,
        },
        {
          vista,
          filtro,
          arquivadasAbertas,
          paradasAbertas,
          agoraMs: agora,
          eu: atuais.eu,
          departamento: deptoAtivo || undefined,
          tipo: tipoFiltro,
          etiquetas: etiquetasSel,
          ordenacao,
          linha: (atuais.linhas?.length ?? 0) > 1 ? linhaSel : undefined,
          slaMetas: atuais.slaMetas,
          expediente: atuais.expediente ?? null,
        },
      ),
    [atuais.esperando, atuais.conversas, atuais.meusDepartamentos, atuais.eu, atuais.linhas, atuais.slaMetas, atuais.expediente, ia, dono, vista, filtro, arquivadasAbertas, paradasAbertas, agora, deptoAtivo, tipoFiltro, etiquetasSel, ordenacao, linhaSel],
  );

  useEffect(() => {
    setLimiteRender(PAGE_SIZE);
  }, [vista, filtro, tipoFiltro, etiquetasSel, ordenacao, linhaSel]);

  const [bulkErro, setBulkErro] = useState<string | null>(null);
  const [confirmarResolverBulk, setConfirmarResolverBulk] = useState(false);
  const [mostrarTodasEtiquetas, setMostrarTodasEtiquetas] = useState(false);

  async function executarBulk(op: "resolver" | "silenciar" | "etiquetar" | "naoLida") {
    const slugs = [...selecionadas];
    if (slugs.length === 0 || bulkOcupado) return;
    if (op === "etiquetar" && !bulkTag.trim()) return;
    setBulkOcupado(true);
    setBulkErro(null);
    try {
      if (op === "resolver") {
        const resultados = await Promise.allSettled(
          slugs.map(async (slug) => {
            const res = await fetch("/api/atendimento/atribuicao", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ slug, acao: "resolver" }),
            });
            const corpo = await res.json().catch(() => null);
            // A causa do servidor (não só o slug) para o aviso em massa poder mostrá-la.
            const erroResposta = erroDaRespostaAtribuicao(res.status, corpo);
            if (erroResposta) throw erroResposta;
            // Cada sucesso entra no overlay NA HORA (obs6/O3): uma busca antiga em voo
            // não pode reverter a resolução em massa depois que ela confirmou.
            caixaCtx?.confirmarVarias(confirmacoesDeAtribuicao("resolver", slug, corpo, Date.now()));
            return slug;
          }),
        );
        const falhas = slugs.filter((_, i) => resultados[i]?.status === "rejected");
        if (falhas.length > 0) {
          setSelecionadas(new Set(falhas));
          const detalhe = resultados
            .map((r) => (r.status === "rejected" && r.reason instanceof ErroAtribuicao ? r.reason.message : ""))
            .find(Boolean);
          setBulkErro(
            (falhas.length === slugs.length
              ? "Não foi possível resolver as conversas selecionadas. Tente de novo."
              : `Não foi possível resolver ${falhas.length} de ${slugs.length} conversas. Elas continuam selecionadas.`) +
              (detalhe ? ` (${detalhe})` : ""),
          );
          await buscarFila();
          return;
        }
      } else {
        const res = await fetch("/api/triage", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "bulk",
            value: { slugs, op, ...(op === "etiquetar" ? { etiqueta: bulkTag.trim() } : {}) },
          }),
        });
        if (!res.ok) {
          const d = (await res.json().catch(() => null)) as { error?: unknown } | null;
          const detalhe = typeof d?.error === "string" && d.error.trim() ? d.error : null;
          setBulkErro(
            detalhe
              ? `Não foi possível aplicar a ação em massa: ${detalhe}`
              : "Não foi possível aplicar a ação em massa. Tente de novo.",
          );
          return;
        }
      }
      setSelecionadas(new Set());
      setModoBulk(false);
      setBulkTag("");
      await buscarFila();
    } catch {
      setBulkErro("Erro de conexão ao aplicar a ação em massa. Tente de novo.");
    } finally {
      setBulkOcupado(false);
    }
  }

  const atual = useMemo(() => {
    const m = /\/g\/([^/]+)$/.exec(pathname);
    if (!m?.[1]) return null;
    try {
      return decodeURIComponent(m[1]);
    } catch {
      return m[1];
    }
  }, [pathname]);

  const abertas = dono ? fila.abertas : fila.contagens.esperando;
  let posicao = -1;

  return (
    <section aria-label="Caixa de entrada" className={cn("flex min-h-0 flex-col border-r border-line bg-surface max-[860px]:border-r-0", className)}>
      <header className="flex flex-col gap-3.5 border-b border-line px-5 pb-3.5 pt-5 max-[860px]:px-4 max-[860px]:pt-4">
        <div className="flex flex-wrap items-baseline gap-2.5">
          <h1 className="whitespace-nowrap font-title text-[24px] font-medium leading-[1.1] tracking-[-0.01em] text-fg">Caixa de entrada</h1>
          <span className="whitespace-nowrap font-mono text-[12px] tabular-nums text-fg-faint max-[560px]:hidden">
            {abertas === 0 ? "tudo em dia" : `${abertas} ${abertas === 1 ? "aberta" : "abertas"}`}
          </span>
          {dono && (
            <div className="ml-auto flex items-center gap-1">
              <Button
                type="button"
                size="sm"
                variant={modoBulk ? "subtle" : "ghost"}
                onClick={() => {
                  setModoBulk((v) => !v);
                  setSelecionadas(new Set());
                  setBulkErro(null);
                  setConfirmarResolverBulk(false);
                }}
              >
                {modoBulk ? "Cancelar" : "Selecionar"}
              </Button>
              <button
                type="button"
                onClick={() => window.dispatchEvent(new Event("cmdk:open"))}
                aria-label="Buscar conversa ou mensagem"
                title="Buscar conversa ou mensagem"
                className="grid h-8 w-8 shrink-0 place-items-center rounded-control text-fg-dim transition-colors hover:bg-elevated hover:text-fg max-[860px]:h-10 max-[860px]:w-10 min-[861px]:hidden"
              >
                <Icone nome="search" />
              </button>
              <Link
                href="/novo"
                title="Nova conversa"
                aria-label="Nova conversa"
                className="-my-1.5 grid h-8 w-8 shrink-0 place-items-center self-center rounded-control text-fg-dim transition-colors hover:bg-elevated hover:text-fg max-[860px]:h-10 max-[860px]:w-10"
              >
                <Icone nome="plus" />
              </Link>
            </div>
          )}
        </div>
        <Segmentado
          rotulo="Mostrar"
          valor={vista}
          aoMudar={mudarVista}
          className="flex-wrap max-[860px]:[&>button]:h-9"
          opcoes={[
            { valor: "fila" as const, rotulo: "Fila", num: fila.contagens.fila },
            { valor: "esperando" as const, rotulo: "Esperando", num: fila.contagens.esperando },
            { valor: "nao_lidas" as const, rotulo: "Não lidas", num: contagensExtras.naoLidas || undefined },
            { valor: "departamento" as const, rotulo: "Departamento" },
            { valor: "minhas" as const, rotulo: "Minhas", num: fila.contagens.minhas },
            ...(dono ? [{ valor: "ia" as const, rotulo: "Com a IA", num: fila.contagens.ia }] : []),
            ...(dono ? [{ valor: "adiadas" as const, rotulo: "Adiadas", num: contagensExtras.adiadas || undefined }] : []),
            ...(dono ? [{ valor: "resolvidas" as const, rotulo: "Resolvidas" }] : []),
            { valor: "todas" as const, rotulo: "Todas" },
          ]}
        />
        {(atuais.linhas?.length ?? 0) > 1 && (
          <Segmentado
            rotulo="Linha"
            valor={linhaSel}
            aoMudar={(v) => {
              setLinhaSel(v);
              try {
                window.localStorage.setItem(CHAVE_LINHA, v);
              } catch {
                /* vale só nesta aba */
              }
            }}
            className="flex-wrap max-[860px]:[&>button]:min-h-10"
            opcoes={[
              {
                valor: "todas" as const,
                rotulo: "Todas",
                num:
                  Object.values(fila.contagensPorLinha ?? {}).reduce((acc, c) => acc + c.naoLidas, 0) || undefined,
              },
              ...(atuais.linhas ?? []).map((l) => ({
                valor: l.id,
                rotulo: l.rotulo,
                num: fila.contagensPorLinha?.[l.id]?.naoLidas || undefined,
              })),
            ]}
          />
        )}
        <div className="flex flex-wrap items-center gap-2 text-[12px]">
          <Select
            tamanho="sm"
            aria-label="Tipo de conversa"
            value={tipoFiltro}
            onChange={(e) => setTipoFiltro(e.target.value as FiltroTipoConversa)}
          >
            <option value="todos">DMs e grupos</option>
            <option value="dm">Só DMs</option>
            <option value="grupo">Só grupos</option>
          </Select>
          <Select
            tamanho="sm"
            aria-label="Ordenação"
            value={ordenacao}
            onChange={(e) => setOrdenacao(e.target.value as OrdenacaoFila)}
          >
            <option value="recente">Mais recentes</option>
            <option value="espera">Maior espera</option>
            <option value="nome">Nome A-Z</option>
          </Select>
          {todasEtiquetas.length > 0 && (
            <div className="flex flex-wrap items-center gap-1">
              {(mostrarTodasEtiquetas ? todasEtiquetas : todasEtiquetas.slice(0, 6)).map((tag) => {
                const ativa = etiquetasSel.includes(tag);
                return (
                  <button
                    key={tag}
                    type="button"
                    aria-pressed={ativa}
                    onClick={() =>
                      setEtiquetasSel((cur) => (ativa ? cur.filter((x) => x !== tag) : [...cur, tag]))
                    }
                    className={cn(
                      "inline-flex min-h-[22px] items-center rounded-tag border px-2 py-0.5 text-[11.5px] transition-colors max-[860px]:min-h-10 max-[860px]:px-3",
                      ativa
                        ? "border-accent bg-accent-soft text-accent"
                        : "border-line bg-surface-2 text-fg-dim hover:text-fg",
                    )}
                  >
                    #{tag}
                  </button>
                );
              })}
              {todasEtiquetas.length > 6 && (
                <button
                  type="button"
                  onClick={() => setMostrarTodasEtiquetas((v) => !v)}
                  className="inline-flex min-h-[22px] items-center rounded-tag border border-line bg-surface px-2 py-0.5 text-[11.5px] text-fg-faint hover:text-fg max-[860px]:min-h-10 max-[860px]:px-3"
                >
                  {mostrarTodasEtiquetas ? "Menos" : `+${todasEtiquetas.length - 6} mais`}
                </button>
              )}
            </div>
          )}
        </div>
        {vista === "departamento" && opcoesDepto.length > 1 && (
          <div className="flex items-center gap-2 text-[12.5px] text-fg-faint">
            <span>Departamento</span>
            <Select tamanho="sm" aria-label="Departamento" value={deptoAtivo} onChange={(e) => setDepto(e.target.value)}>
              {!dono && <option value="">Todos os meus</option>}
              {opcoesDepto.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.nome}
                </option>
              ))}
            </Select>
          </div>
        )}
        <label className="flex h-[34px] items-center gap-2 rounded-control border border-line-2 bg-surface px-2.5 text-fg-faint transition-colors focus-within:border-accent focus-within:shadow-[0_0_0_3px_var(--color-accent-soft)] max-[860px]:h-10">
          <Icone nome="search" />
          <span className="sr-only">Filtrar a fila</span>
          <input
            value={filtro}
            onChange={(e) => setFiltro(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                setFiltro("");
                e.currentTarget.blur();
              }
            }}
            placeholder="Filtrar por cliente ou etiqueta…"
            autoComplete="off"
            spellCheck={false}
            className="min-w-0 flex-1 bg-transparent text-[14px] text-fg outline-none placeholder:text-fg-mute max-[860px]:text-[16px]"
          />
          {filtro && (
            <button
              type="button"
              onClick={() => setFiltro("")}
              aria-label="Limpar filtro"
              className="-mr-1 grid h-6 w-6 place-items-center rounded-[6px] text-fg-faint hover:bg-elevated hover:text-fg max-[860px]:h-10 max-[860px]:w-10"
            >
              <Icone nome="x" tamanho={14} />
            </button>
          )}
        </label>
      </header>

      {aviso}

      {modoBulk && (
        <div className="flex flex-wrap items-center gap-1.5 border-b border-line bg-surface-2 px-4 py-2 text-[12px]">
          <span className="font-mono font-semibold text-fg">
            {selecionadas.size === 1 ? "1 selecionada" : `${selecionadas.size} selecionadas`}
          </span>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={bulkOcupado || fila.ordem.length === 0}
            onClick={() => {
              setConfirmarResolverBulk(false);
              if (selecionadas.size === fila.ordem.length) setSelecionadas(new Set());
              else setSelecionadas(new Set(fila.ordem));
            }}
          >
            {selecionadas.size === fila.ordem.length && fila.ordem.length > 0 ? "Limpar seleção" : "Selecionar todas"}
          </Button>
          {selecionadas.size > 0 && (
            <>
              {confirmarResolverBulk ? (
                <>
                  <Button
                    type="button"
                    size="sm"
                    variant="atencao"
                    disabled={bulkOcupado}
                    onClick={() => {
                      setConfirmarResolverBulk(false);
                      void executarBulk("resolver");
                    }}
                  >
                    Confirmar resolver ({selecionadas.size})
                  </Button>
                  <Button type="button" size="sm" variant="ghost" disabled={bulkOcupado} onClick={() => setConfirmarResolverBulk(false)}>
                    Cancelar
                  </Button>
                </>
              ) : (
                <Button type="button" size="sm" variant="subtle" disabled={bulkOcupado} onClick={() => setConfirmarResolverBulk(true)}>
                  Resolver
                </Button>
              )}
              <Button type="button" size="sm" variant="ghost" disabled={bulkOcupado} onClick={() => void executarBulk("silenciar")}>
                Silenciar
              </Button>
              <Button type="button" size="sm" variant="ghost" disabled={bulkOcupado} onClick={() => void executarBulk("naoLida")}>
                Não lida
              </Button>
              <div className="flex items-center gap-1">
                <input
                  value={bulkTag}
                  aria-label="Nome da etiqueta"
                  onChange={(e) => setBulkTag(e.target.value)}
                  placeholder="etiqueta"
                  className="w-24 rounded-[6px] border border-line bg-surface px-1.5 py-0.5 text-[11.5px] text-fg"
                />
                <Button type="button" size="sm" variant="ghost" disabled={bulkOcupado || !bulkTag.trim()} onClick={() => void executarBulk("etiquetar")}>
                  Aplicar
                </Button>
              </div>
            </>
          )}
        </div>
      )}

      {bulkErro && (
        <div role="alert" className="flex items-center justify-between gap-2 border-b border-danger/30 bg-danger-bg px-4 py-2 text-[12px] text-danger">
          <span>{bulkErro}</span>
          <button type="button" onClick={() => setBulkErro(null)} className="shrink-0 underline underline-offset-2">
            Fechar
          </button>
        </div>
      )}

      <nav
        aria-label="Conversas da fila"
        className="min-h-0 flex-1 overflow-y-auto"
        onScroll={(e) => {
          const el = e.currentTarget;
          if (el.scrollHeight - el.scrollTop - el.clientHeight < 200 && fila.ordem.length > limiteRender) {
            setLimiteRender((l) => l + PAGE_SIZE);
          }
        }}
      >
        {fila.ordem.length === 0 && fila.secoes.every((s) => s.id !== "arquivadas" && s.id !== "paradas") ? (
          filtro.trim() ? (
            <Vazio titulo={`Nada encontrado para “${filtro.trim()}”`}>
              <p>Tente outro nome ou etiqueta, ou procure em Todas.</p>
              <Button variant="ghost" size="sm" className="mt-3" onClick={() => setFiltro("")}>
                Limpar filtro
              </Button>
            </Vazio>
          ) : vista === "esperando" ? (
            <Vazio titulo="Ninguém esperando você">
              <p>Quem escrever e ficar sem resposta aparece aqui, o mais antigo primeiro.</p>
              <Button variant="ghost" size="sm" className="mt-3" onClick={() => mudarVista("todas")}>
                Ver todas as conversas
              </Button>
            </Vazio>
          ) : vista === "fila" ? (
            <Vazio titulo="Ninguém na fila">
              <p>Quem escrever e ninguém tiver assumido aparece aqui. Assuma uma conversa para ela sair daqui.</p>
            </Vazio>
          ) : vista === "minhas" ? (
            <Vazio titulo="Nenhuma conversa sua">
              <p>Conversas que você assume, ou que recebe por delegação, aparecem aqui.</p>
            </Vazio>
          ) : vista === "departamento" ? (
            opcoesDepto.length === 0 ? (
              <Vazio titulo={dono ? "Nenhum departamento ainda" : "Você não está em nenhum departamento"}>
                <p>
                  {dono ? (
                    <>
                      Crie os departamentos em{" "}
                      <Link href="/equipe" className="text-accent underline-offset-2 hover:underline">
                        Equipe
                      </Link>
                      .
                    </>
                  ) : (
                    "Peça ao responsável para incluir você em um departamento."
                  )}
                </p>
              </Vazio>
            ) : (
              <Vazio titulo="Nenhuma conversa neste departamento">
                <p>Quando uma conversa entrar aqui (pela IA ou por alguém da equipe), ela aparece nesta lista.</p>
              </Vazio>
            )
          ) : vista === "ia" ? (
            <Vazio titulo="A IA não está cuidando de nenhuma conversa">
              <p>Respostas agendadas ou saindo e perguntas esperando o seu OK aparecem aqui.</p>
            </Vazio>
          ) : vista === "nao_lidas" ? (
            <Vazio titulo="Nenhuma conversa não lida">
              <p>Quando houver mensagens novas ou conversas marcadas como não lidas, elas aparecem aqui.</p>
            </Vazio>
          ) : vista === "adiadas" ? (
            <Vazio titulo="Nenhuma conversa adiada">
              <p>Conversas que você adiar para responder depois aparecem aqui.</p>
            </Vazio>
          ) : vista === "resolvidas" ? (
            <Vazio titulo="Nenhuma conversa resolvida">
              <p>Conversas encerradas aparecem aqui e voltam para a fila se o cliente escrever de novo.</p>
            </Vazio>
          ) : dono ? (
            <Vazio titulo="Nenhuma conversa ainda">
              <p>
                Conecte o WhatsApp em{" "}
                <Link href="/config" className="text-accent underline-offset-2 hover:underline">
                  Configurações
                </Link>{" "}
                e ligue a captura dos grupos que você acompanha.
              </p>
            </Vazio>
          ) : (
            <Vazio titulo="Nenhuma conversa ainda">
              <p>As conversas da equipe aparecem aqui assim que chegarem.</p>
            </Vazio>
          )
        ) : (
          fila.secoes.map((s) => (
            <div key={s.id} role="group" aria-label={s.titulo}>
              <CabecalhoSecao
                secao={s}
                agoraMs={agora}
                onAlternar={
                  filtro.trim()
                    ? undefined
                    : s.id === "arquivadas"
                      ? () => setArquivadasAbertas((v) => !v)
                      : s.id === "paradas"
                        ? () => setParadasAbertas((v) => !v)
                        : undefined
                }
              />
              {s.id === "esperando" && s.total === 0 && !filtro.trim() && (
                <p className="px-5 py-4 text-[13px] text-fg-faint max-[860px]:px-4">
                  Ninguém esperando há menos de 7 dias. As conversas paradas ficam logo abaixo.
                </p>
              )}
              {s.linhas.map((l) => {
                posicao += 1;
                if (posicao >= limiteRender) return null;
                return (
                  <InboxItem
                    key={`${s.id}-${l.slug}`}
                    linha={l}
                    href={rotas.chat(l.slug)}
                    fotoUrl={l.avatarPath ? rotas.midia(l.avatarPath) : null}
                    agoraMs={agora}
                    atual={l.slug === atual}
                    mostrarLinha={(atuais.linhas?.length ?? 0) > 1}
                    selecionavel={modoBulk}
                    selecionada={selecionadas.has(l.slug)}
                    onReabrirAtual={() => {
                      // Mesmo caminho O2 do visto no Timeline: overlay na hora, sem GET completo nem refresh global.
                      const v = rotas.visto(l.slug, new Date().toISOString());
                      fetch(v.url, {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify(v.body),
                      })
                        .then(async (r) => {
                          checarSessao(r, rotas);
                          if (!r.ok) return;
                          const confs = confirmacoesDeVisto(await r.json().catch(() => null), l.slug);
                          if (confs) caixaCtx?.confirmarVarias(confs);
                        })
                        .catch(() => {});
                    }}
                    onToggleSelect={() =>
                      setSelecionadas((cur) => {
                        const next = new Set(cur);
                        if (next.has(l.slug)) next.delete(l.slug);
                        else next.add(l.slug);
                        return next;
                      })
                    }
                  />
                );
              })}
            </div>
          ))
        )}
        {fila.ordem.length > limiteRender && (
          <div className="p-3 text-center">
            <Button type="button" size="sm" variant="ghost" onClick={() => setLimiteRender((l) => l + PAGE_SIZE)}>
              Mostrar mais ({fila.ordem.length - limiteRender} restantes)
            </Button>
          </div>
        )}
      </nav>
    </section>
  );
}
