"use client";

import { type ReactNode, useCallback, useEffect, useId, useRef, useState } from "react";
import type { AtribuicaoFila } from "@/lib/caixa";
import { atribuicaoConfirmadaDe, confirmacoesDeAtribuicao } from "@/lib/caixa-atualizacao";
import type { UltimoAtendimento } from "@/lib/ultimo-atendimento";
import type { RotasPainel } from "@/lib/rotas-painel";
import { ErroAtribuicao, erroDaRespostaAtribuicao, mensagemDeErro } from "@/lib/equipe/erro-atribuicao";
import { MSG_DELEGAR_SEM_RESUMO } from "@/lib/equipe/resumo-passagem";
import { checarSessao, useRotas } from "../RotasPainel";
import { BotaoConfirmar, Button, Icone, Select, cn } from "../ui";
import { useCaixaConfirmacao } from "./contexto-caixa";
import { invalidarLeituras } from "./leitura-compartilhada";
import { SeloPresencaConversa } from "./SeloPresencaConversa";

export interface AtribuicaoConversaProps {
  slug: string;
  /** Login de quem olha, ou `@dono`. */
  eu: string;
  inicial: AtribuicaoFila;
  departamentos: { id: string; nome: string }[];
  /** Quem pode receber a conversa (sem quem está olhando). */
  equipe: { id: string; nome: string }[];
  ultimoAtendimento?: UltimoAtendimento | null;
  /** Conversa em modo autônomo (IA respondendo sozinha). */
  autonomo?: boolean;
  /** Estado otimista local: quem está olhando acabou de clicar em "Assumir atendimento". */
  assumidoLocal?: boolean;
  /** Assumir/Resolver/Reabrir: no desktop moram no compositor; no celular, dentro do painel de gestão. */
  acoes?: ReactNode;
  /** Conversa resolvida: entra no resumo de uma linha do celular. */
  resolvida?: boolean;
}

const ROTA = "/api/atendimento/atribuicao";

/** Corpo do contrato da rota: `{ slug, acao, para?, departamento?, resumo?, motivo? }`. */
export type CorpoAtribuicao = {
  acao: "assumir" | "soltar" | "resolver" | "reabrir" | "delegar" | "departamento";
  para?: string;
  departamento?: string | null;
  nota?: string;
  /** Resumo da passagem (F8): o que quem recebe precisa saber sem reler a conversa. */
  resumo?: string;
  /** Motivo curto da delegação (F8), opcional. */
  motivo?: string;
  /** Só com o gesto explícito de delegar sem resumo (F8). */
  confirmadoSemResumo?: boolean;
};

/** O que a rota de atribuição devolveu (contrato O2): aplicado ou não, chaves e o instante gravados. */
export interface ResultadoAtribuicaoCli {
  ok: boolean;
  aplicou?: boolean;
  atribuicao?: { responsavel?: string | null; departamento?: string | null; resolvidoEm?: string } | null;
  slug?: string;
  canonico?: string;
  chaves?: string[];
  resolvidoEm?: string | null;
}

/**
 * Envia uma ação de atribuição. A rota também marca a conversa como resolvida quando a ação é "resolver".
 * Falha nunca é muda: o erro carrega a mensagem do servidor (ex.: 409 "Esta conversa já
 * está com Fulano") ou o aviso de conexão, para quem chamou mostrar na tela.
 * Sucesso devolve o corpo da rota para o chamador confirmar o estado na hora —
 * sem refresh global, e `aplicou=false` reconciliado em vez de presumido.
 */
async function enviarAtribuicao(slug: string, corpo: CorpoAtribuicao, rotas: RotasPainel): Promise<ResultadoAtribuicaoCli> {
  let res: Response;
  try {
    res = await fetch(ROTA, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ slug, ...corpo }),
    });
  } catch {
    throw new ErroAtribuicao("Não foi possível salvar agora. Confira a conexão e tente de novo.", 0);
  }
  // Sessão vencida (ou conta desativada) na área da equipe leva ao login, como as outras rotas da conversa.
  checarSessao(res, rotas);
  const dados = (await res.json().catch(() => null)) as ResultadoAtribuicaoCli | null;
  const erro = erroDaRespostaAtribuicao(res.status, dados);
  if (erro) throw erro;
  return dados ?? { ok: true };
}

/** A fila e a faixa de gestão só mudam depois da resposta do servidor. */
export function useAtribuir(slug: string) {
  const rotas = useRotas();
  const caixa = useCaixaConfirmacao();
  return useCallback(async (corpo: CorpoAtribuicao) => {
    try {
      const r = await enviarAtribuicao(slug, corpo, rotas);
      caixa?.confirmarVarias(confirmacoesDeAtribuicao(corpo.acao, slug, r, Date.now()));
      invalidarLeituras(ROTA);
      window.dispatchEvent(new CustomEvent("atribuicao:mudou", {
        detail: { chaves: r.chaves ?? [slug], acao: r.aplicou !== false ? corpo.acao : null },
      }));
      return r;
    } catch (e) {
      if (e instanceof ErroAtribuicao && e.atribuicao) {
        caixa?.confirmarVarias(confirmacoesDeAtribuicao("assumir", slug,
          { ok: true, aplicou: false, atribuicao: e.atribuicao, canonico: slug }, Date.now()));
      }
      throw e;
    }
  }, [slug, rotas, caixa]);
}

/**
 * Responsável e departamento da conversa aberta: chips, trocar departamento, assumir,
 * soltar e delegar (a uma pessoa, com departamento opcional). Sem responsável, mostra
 * quem atendeu por último. Cada ação confirmada atualiza o estado na hora (resposta
 * da rota + overlay da Caixa) — nada de refresh global; falha reconcilia com o que
 * o servidor devolveu (ex.: o 409 do "assumir" ocupado).
 */
export function AtribuicaoConversa({
  slug,
  eu,
  inicial,
  departamentos,
  equipe,
  ultimoAtendimento,
  autonomo = false,
  assumidoLocal = false,
  acoes,
  resolvida = false,
}: AtribuicaoConversaProps) {
  const atribuir = useAtribuir(slug);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  /** Atribuição já confirmada pelo servidor nesta sessão da conversa (resposta da mutação); vale sobre `inicial` até a leitura seguinte. */
  const [confirmada, setConfirmada] = useState<AtribuicaoFila | null>(null);
  /** Celular: a gestão nasce recolhida numa linha de status; o painel abre por cima do toque. */
  const [gestaoAberta, setGestaoAberta] = useState(false);
  const [deptoLocal, setDeptoLocal] = useState(inicial.departamento ?? "");
  const [delegando, setDelegando] = useState(false);
  const atual: AtribuicaoFila = confirmada ?? inicial;

  useEffect(() => {
    setDeptoLocal(atual.departamento ?? "");
    // Só quando o departamento exibido muda (prop nova ou confirmação); o slug troca zera a confirmada abaixo.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [atual.departamento]);

  useEffect(() => {
    setGestaoAberta(false);
    setDelegando(false);
    setConfirmada(null);
  }, [slug]);

  // Uma ação confirmada pela fila também atualiza a faixa de gestão.
  useEffect(() => {
    setConfirmada(null);
  }, [inicial.responsavel, inicial.departamento, inicial.departamentoSugerido]);

  /** A atribuição que o servidor devolveu virada exibição (nomes da lista conhecida; o resto é o login até a leitura seguinte). */
  const reconciliar = (bruta: unknown) => {
    const conf = atribuicaoConfirmadaDe(bruta);
    if (!conf) return;
    setConfirmada((base) => {
      const anterior = base ?? inicial;
      const responsavel = conf.responsavel !== undefined ? conf.responsavel : anterior.responsavel;
      const departamento = conf.departamento !== undefined ? conf.departamento : anterior.departamento;
      return {
        departamento,
        departamentoNome:
          departamento === anterior.departamento
            ? anterior.departamentoNome
            : (departamentos.find((d) => d.id === departamento)?.nome ?? null),
        departamentoSugerido: departamento === anterior.departamento ? anterior.departamentoSugerido : false,
        responsavel,
        responsavelNome:
          responsavel === anterior.responsavel
            ? anterior.responsavelNome
            : responsavel === null
              ? null
              : (equipe.find((p) => p.id === responsavel)?.nome ?? responsavel),
      };
    });
  };

  const executar = async (corpo: CorpoAtribuicao) => {
    if (ocupado) return;
    setOcupado(true);
    setErro(null);
    try {
      const r = await atribuir(corpo);
      reconciliar(r);
      if (r.aplicou !== false) {
        setDelegando(false);
      }
    } catch (e) {
      setErro(mensagemDeErro(e, "Não foi possível salvar. Tente de novo."));
      // O servidor é a verdade sobre responsável e departamento: o 409 traz a atribuição
      // vigente nela — reconcilia com ela em vez de presumir a mudança (e sem refresh).
      if (e instanceof ErroAtribuicao && e.atribuicao) reconciliar({ atribuicao: e.atribuicao });
      setDeptoLocal(atual.departamento ?? "");
    } finally {
      setOcupado(false);
    }
  };

  const meu = atual.responsavel === eu || assumidoLocal;
  const livre = atual.responsavel === null && !assumidoLocal;
  const nomeResponsavel = meu ? "você" : (atual.responsavelNome ?? atual.responsavel);

  // O <select> já mostra o departamento atual: o chip com o mesmo nome era só ruído.
  // Fica o selo "sugerido pela IA" quando é o caso — informação que o select não carrega.
  const seletorDepartamento = (className?: string) =>
    departamentos.length > 0 ? (
      <Select
        tamanho="sm"
        aria-label="Trocar departamento"
        className={className}
        disabled={ocupado}
        value={deptoLocal}
        onChange={(e) => {
          const novo = e.target.value;
          setDeptoLocal(novo);
          void executar({ acao: "departamento", departamento: novo || null });
        }}
      >
        <option value="">Sem departamento</option>
        {departamentos.map((d) => (
          <option key={d.id} value={d.id}>
            {d.nome}
          </option>
        ))}
      </Select>
    ) : null;

  const seloSugerido = atual.departamentoSugerido && atual.departamentoNome && (
    <span className="whitespace-nowrap text-id-ia" title="Departamento sugerido pela IA; confirme ou troque">
      sugerido pela IA
    </span>
  );

  const linhaResponsavel = (
    <span className="inline-flex items-center gap-1.5">
      <Icone nome={livre ? "clock" : "user"} tamanho={13} className="shrink-0 text-fg-faint" />
      {livre ? (
        <>
          Sem responsável
          {ultimoAtendimento?.atendente && <span className="text-fg-faint"> · último atendimento: {ultimoAtendimento.atendente}</span>}
        </>
      ) : (
        <>Com {nomeResponsavel}</>
      )}
      {autonomo && <span className="whitespace-nowrap text-id-ia">· IA respondendo</span>}
    </span>
  );

  const botaoSoltar = meu ? (
    <Button size="sm" variant="ghost" disabled={ocupado} onClick={() => void executar({ acao: "soltar" })}>
      Soltar
    </Button>
  ) : null;

  const botaoDelegar = equipe.length > 0 ? (
    <Button
      size="sm"
      variant="ghost"
      aria-expanded={delegando}
      title="Delegar para outra pessoa da equipe (também desliga a IA autônoma nesta conversa)"
      onClick={() => setDelegando((v) => !v)}
      disabled={ocupado}
    >
      Delegar
    </Button>
  ) : null;

  /** Resumo de uma linha no celular: responsável · departamento · IA · resolvida. */
  const resumoGestao = [
    livre ? "Sem responsável" : `Com ${nomeResponsavel}`,
    atual.departamentoNome ?? "sem departamento",
    autonomo ? "IA respondendo" : null,
    resolvida ? "resolvida" : null,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <div className="flex min-h-0 min-w-0 flex-col gap-2 border-b border-line bg-surface px-5 py-2 text-[12.5px] text-fg-dim max-[860px]:max-h-[calc(100dvh-14rem)] max-[860px]:gap-0 max-[860px]:overflow-y-auto max-[860px]:overscroll-y-contain max-[860px]:px-3 max-[860px]:py-0">
      {/* Desktop: a linha completa de gestão, como sempre foi. Sem seletor (nenhum
          departamento configurado), o nome atual continua visível em texto.
          No celular, esta raiz rola por dentro quando a altura encolhe (teclado aberto):
          max-h em dvh descontando cabeçalho, trilho e compositor. */}
      <div className="flex shrink-0 flex-wrap items-center gap-2 max-[860px]:hidden">
        {seletorDepartamento() ??
          (atual.departamentoNome && (
            <span title="Departamento da conversa" className="max-w-56 truncate">
              {atual.departamentoNome}
            </span>
          ))}
        {seloSugerido}
        {linhaResponsavel}
        <SeloPresencaConversa slug={slug} />
        <div className="ml-auto flex items-center gap-1.5">
          {botaoSoltar}
          {botaoDelegar}
        </div>
      </div>

      {/* Celular: uma linha de status que expande a gestão (departamento, responsável,
          assumir/resolver, soltar, delegar) sem roubar a altura do histórico. */}
      <button
        type="button"
        aria-expanded={gestaoAberta}
        aria-label={
          gestaoAberta
            ? "Gestão da conversa. Recolher"
            : `Gestão da conversa: ${resumoGestao}. Expandir para departamento, responsável e ações`
        }
        onClick={() => setGestaoAberta((v) => !v)}
        className="flex min-h-10 w-full shrink-0 items-center gap-2 text-left min-[861px]:hidden"
      >
        <Icone nome={livre ? "clock" : "user"} tamanho={13} className="shrink-0 text-fg-faint" />
        {/* Fechado: o resumo. Aberto: título simples — o painel abaixo já mostra os mesmos dados. */}
        <span title={gestaoAberta ? undefined : resumoGestao} className="min-w-0 flex-1 truncate">
          {gestaoAberta ? "Gestão da conversa" : resumoGestao}
        </span>
        <Icone
          nome="chev-d"
          tamanho={14}
          className={cn("shrink-0 text-fg-faint transition-transform motion-reduce:transition-none", gestaoAberta && "rotate-180")}
        />
      </button>
      {gestaoAberta && (
        <div className="flex shrink-0 flex-col gap-2 pb-2.5 min-[861px]:hidden">
          <div className="flex items-center gap-2">
            {seletorDepartamento("min-w-0 flex-1") ?? (
              <span title={atual.departamentoNome ?? undefined} className="min-w-0 flex-1 truncate text-fg-faint">
                {atual.departamentoNome ?? "sem departamento"}
              </span>
            )}
            {seloSugerido}
          </div>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            {linhaResponsavel}
            <SeloPresencaConversa slug={slug} />
          </div>
          {(acoes || botaoSoltar || botaoDelegar) && (
            <div className="flex flex-wrap items-center gap-1.5">
              {acoes}
              {botaoSoltar}
              {botaoDelegar}
            </div>
          )}
        </div>
      )}

      {delegando && (
        <div
          onKeyDown={(e) => { if (e.key === "Escape") setDelegando(false); }}
          className={cn(
            "shrink-0 rounded-control border border-line-2 bg-surface-2 p-2 max-[860px]:mb-2.5",
            !gestaoAberta && "max-[860px]:hidden",
          )}
        >
          <FormularioDelegacao
            key={slug}
            slug={slug}
            equipe={equipe}
            departamentos={departamentos}
            ocupado={ocupado}
            executar={executar}
          />
        </div>
      )}

      {erro && (
        <span role="alert" className="shrink-0 text-danger max-[860px]:pb-2">
          {erro}
        </span>
      )}
    </div>
  );
}

/** A mesma passagem de atendimento na faixa de gestão e no menu da fila. */
export function FormularioDelegacao({
  slug, equipe, departamentos, ocupado, executar,
}: Pick<AtribuicaoConversaProps, "slug" | "equipe" | "departamentos"> & {
  ocupado: boolean;
  executar: (corpo: CorpoAtribuicao) => Promise<void>;
}) {
  const idResumo = useId();
  const [paraDelegar, setParaDelegar] = useState("");
  const [deptoDelegar, setDeptoDelegar] = useState("");
  const [resumoDelegar, setResumoDelegar] = useState("");
  const [motivoDelegar, setMotivoDelegar] = useState("");
  /** Quem digitou não tem o texto sobrescrito pelo rascunho que chega depois. */
  const resumoEditado = useRef(false);

  // Ao abrir a delegação, pré-preenche o resumo da passagem (F8). Sem resposta
  // ou com falha, o campo fica vazio e editável — delegar nunca trava por isso.
  useEffect(() => {
    let alive = true;
    resumoEditado.current = false;
    fetch(`/api/atendimento/resumo-passagem?slug=${encodeURIComponent(slug)}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { sugestao?: string } | null) => {
        if (alive && d?.sugestao && !resumoEditado.current) setResumoDelegar(d.sugestao);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [slug]);

  const delegar = (confirmadoSemResumo = false) =>
    executar({
      acao: "delegar",
      para: paraDelegar,
      ...(deptoDelegar ? { departamento: deptoDelegar } : {}),
      ...(resumoDelegar.trim() ? { resumo: resumoDelegar.trim() } : {}),
      ...(motivoDelegar.trim() ? { motivo: motivoDelegar.trim() } : {}),
      ...(confirmadoSemResumo ? { confirmadoSemResumo: true } : {}),
    });

  const destinoValido = equipe.some((p) => p.id === paraDelegar)
    && (!deptoDelegar || departamentos.some((d) => d.id === deptoDelegar));
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <Select
          tamanho="sm"
          aria-label="Delegar para"
          title={equipe.find((p) => p.id === paraDelegar)?.nome ?? "Escolha a pessoa"}
          // max-w-full/min-w-0: nem a opção mais longa (pessoa ou departamento) estoura a linha.
          className="min-w-0 max-w-full max-[860px]:flex-[1_1_100%]"
          value={paraDelegar}
          onChange={(e) => setParaDelegar(e.target.value)}
        >
          <option value="">Escolha a pessoa</option>
          {equipe.map((p) => (
            <option key={p.id} value={p.id}>
              {p.nome}
            </option>
          ))}
        </Select>
        {departamentos.length > 0 && (
          <Select
            tamanho="sm"
            aria-label="Departamento na delegação"
            title={departamentos.find((d) => d.id === deptoDelegar)?.nome ?? "Manter departamento atual"}
            className="min-w-0 max-w-full max-[860px]:flex-[1_1_100%]"
            value={deptoDelegar}
            onChange={(e) => setDeptoDelegar(e.target.value)}
          >
            {/* Destino, não o atual: o texto curto distingue este seletor do de cima
                (que mostra o nome vigente) sem repetir o departamento ativo. */}
            <option value="">Manter departamento atual</option>
            {departamentos.map((d) => (
              <option key={d.id} value={d.id}>
                {d.nome}
              </option>
            ))}
          </Select>
        )}
      </div>
      <div>
        <label htmlFor={idResumo} className="mb-1 block text-[12px] font-medium text-fg-dim">
          Resumo da passagem <span className="font-normal text-fg-faint">(quem receber lê isto primeiro)</span>
        </label>
        <textarea
          id={idResumo}
          rows={3}
          aria-label="Resumo da passagem para quem vai assumir"
          value={resumoDelegar}
          onChange={(e) => {
            resumoEditado.current = true;
            setResumoDelegar(e.target.value);
          }}
          placeholder="Ex.: Cliente quer pneu 205/55; pendente: passar o preço com a montagem…"
          className="min-h-[64px] w-full min-w-0 rounded-control border border-line bg-surface px-2.5 py-1.5 text-[12.5px] text-fg placeholder:text-fg-faint focus:border-accent focus:outline-none"
        />
      </div>
      <input
        type="text"
        aria-label="Motivo opcional da delegação"
        value={motivoDelegar}
        onChange={(e) => setMotivoDelegar(e.target.value)}
        placeholder="Motivo (opcional) — ex.: precisa de pneu, só Oficina…"
        className="min-h-[40px] w-full min-w-0 rounded-control border border-line bg-surface px-2.5 py-1 text-[12.5px] text-fg placeholder:text-fg-faint focus:border-accent focus:outline-none sm:min-h-0"
      />
      <div className="flex flex-wrap justify-end">
        {resumoDelegar.trim() ? (
          <Button size="sm" disabled={!destinoValido || ocupado} onClick={() => void delegar()}>
            Delegar
          </Button>
        ) : (
          <BotaoConfirmar
            className="max-w-full"
            disabled={!destinoValido || ocupado}
            perigo={false}
            pergunta={MSG_DELEGAR_SEM_RESUMO}
            confirmar="Delegar sem resumo"
            aoConfirmar={() => delegar(true)}
          >
            Delegar
          </BotaoConfirmar>
        )}
      </div>
    </div>
  );
}
