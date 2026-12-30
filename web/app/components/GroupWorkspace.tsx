"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import type { AtendimentoComAutor, LeitorConversa } from "@/lib/autores-conversa";
import { podeAssumirConversa, type AtribuicaoFila, type PainelCliente as DadosPainel } from "@/lib/caixa";
import {
  atribuicaoConfirmadaDe,
  confirmadoDeConversa,
  resolvidaAposConfirmacao,
} from "@/lib/caixa-atualizacao";
import type { MessageView } from "@/lib/data";
import type { DadosAtribuicaoConversa } from "@/lib/caixa-dados";
import { ErroAtribuicao, mensagemDeErro } from "@/lib/equipe/erro-atribuicao";
import { variaveisDeResposta } from "@/lib/veiculos";
import { AtribuicaoConversa, useAtribuir } from "./caixa/AtribuicaoConversa";
import { useCaixaConfirmacao } from "./caixa/contexto-caixa";
import { MenuConversa } from "./caixa/MenuConversa";
import { BotaoOpcoes, type AncoraMenu } from "./ui/MenuContexto";
import { PainelCliente } from "./caixa/PainelCliente";
import { chaveConversa, identidadeConta } from "./chat/falhas-envio";
import { atendimentoParaLeitor } from "./chat/format";
import { useRotas } from "./RotasPainel";
import { Timeline } from "./Timeline";
import { Button, IconButton, Icone } from "./ui";

const CHAVE_PAINEL = "wac-painel-cliente";
const ESTREITO = "(max-width: 1360px)";

type Resolucao = "parada" | "salvando" | "feita" | "erro";

/** Resolução e atribuição CONFIRMADAS pelo servidor nesta visita (O1) — separadas do indicador transitório de 2,5 s abaixo. */
interface ConfirmadoConversa {
  resolvida: boolean;
  resolvidoEm: string | null;
  responsavel: string | null;
  responsavelNome: string | null;
  departamento: string | null;
  departamentoNome: string | null;
  departamentoSugerido: boolean;
}

/**
 * Conversa e painel do cliente: o centro e a direita da Caixa. Aqui moram as
 * ações da conversa (atribuição, modo de envio, silenciar, resolver) e o painel,
 * que abre e fecha pelo botão do cabeçalho.
 */
export function GroupWorkspace({
  slug,
  groupName,
  messages,
  ultimoAtendimento,
  total,
  painel,
  agora,
  leitor,
  jidReserva = null,
  aguardandoHistorico = false,
  atribuicao,
  resolvida = false,
  lastSeenInicial = null,
  snoozedUntilInicial = null,
  copilotoLiberado = false,
  autonomoInicial,
  linhaInfo,
}: {
  slug: string;
  groupName: string;
  messages: MessageView[];
  ultimoAtendimento?: AtendimentoComAutor | null;
  /** Total real de mensagens do chat (a lista acima é só a janela final). */
  total?: number;
  painel: DadosPainel;
  /** Relógio do servidor na montagem. */
  agora: number;
  leitor: LeitorConversa;
  /** JID do grupo quando a conversa ainda não tem mensagem (captura recém-ligada). */
  jidReserva?: string | null;
  aguardandoHistorico?: boolean;
  /** Responsável e departamento da conversa, e quem pode receber (ver `atribuicaoDaConversaAberta`). */
  atribuicao: DadosAtribuicaoConversa;
  /** Marcada como resolvida e o cliente não escreveu depois (ver `estaResolvida`): botão verde. */
  resolvida?: boolean;
  lastSeenInicial?: string | null;
  snoozedUntilInicial?: string | null;
  copilotoLiberado?: boolean;
  /** Se a conversa está com IA em modo autônomo (também passado para atendentes). */
  autonomoInicial?: boolean;
  /** Linha da conversa quando há >1 (multi-linha): selo + composer travado. */
  linhaInfo?: { id: string; rotulo: string; cor?: string | null; ultimos4?: string } | null;
}) {
  const rotas = useRotas();
  const router = useRouter();
  const dono = rotas.modo === "dono" ? painel.dono : null;
  const [recebeuMensagem, setRecebeuMensagem] = useState(false);
  const aguardando = aguardandoHistorico && !recebeuMensagem;
  const chaveLocal = chaveConversa(leitor.eu, slug, leitor.donoLogin, leitor.versao);
  const loginAtual = leitor.eu === "@dono" ? leitor.donoLogin : leitor.eu;

  // O cookie de sessão é compartilhado entre abas: se outra aba entrar com OUTRA
  // conta, esta aba velha recarrega em vez de enviar (ou rascunhar) como a conta nova.
  // A conferência no servidor (contaEsperada) é a rede de segurança; isto é o aviso rápido.
  useEffect(() => {
    const CHAVE_SESSAO = "wac-identidade-sessao";
    const minha = identidadeConta(leitor.eu, leitor.donoLogin, leitor.versao);
    try {
      if (window.localStorage.getItem(CHAVE_SESSAO) !== minha) {
        window.localStorage.setItem(CHAVE_SESSAO, minha);
      }
    } catch {
      /* sem armazenamento: a conferência no servidor continua valendo */
    }
    function emOutraAba(e: StorageEvent) {
      if (e.key === CHAVE_SESSAO && e.newValue && e.newValue !== minha) {
        window.location.reload();
      }
    }
    window.addEventListener("storage", emOutraAba);
    return () => window.removeEventListener("storage", emOutraAba);
  }, [leitor.eu, leitor.donoLogin, leitor.versao]);

  // Rascunho do copiloto para o compositor; o nonce reaplica o mesmo texto.
  const [draft, setDraft] = useState<{ text: string; nonce: number } | null>(null);
  const pushDraft = useCallback((text: string) => {
    setDraft((d) => ({ text, nonce: (d?.nonce ?? 0) + 1 }));
  }, []);

  // Painel: ao lado da conversa nas telas largas (lembrado), por cima nas estreitas.
  const [aberto, setAberto] = useState(true);
  const [sobreposto, setSobreposto] = useState(false);
  const [estreito, setEstreito] = useState(false);
  const [pedidoResumo, setPedidoResumo] = useState(0);

  useEffect(() => {
    try {
      if (window.localStorage.getItem(CHAVE_PAINEL) === "fechado") setAberto(false);
    } catch {
      /* sem armazenamento: começa aberto */
    }
    const mq = window.matchMedia(ESTREITO);
    const ler = () => setEstreito(mq.matches);
    ler();
    mq.addEventListener("change", ler);
    return () => mq.removeEventListener("change", ler);
  }, []);

  const alternarPainel = useCallback(() => {
    if (window.matchMedia(ESTREITO).matches) {
      setSobreposto((v) => !v);
      return;
    }
    setAberto((v) => {
      try {
        window.localStorage.setItem(CHAVE_PAINEL, v ? "fechado" : "aberto");
      } catch {
        /* vale só nesta aba */
      }
      return !v;
    });
  }, []);

  const pedirResumo = useCallback(() => {
    if (window.matchMedia(ESTREITO).matches) setSobreposto(true);
    else setAberto(true);
    setPedidoResumo((n) => n + 1);
  }, []);

  const fecharSobreposto = useCallback(() => setSobreposto(false), []);

  const [menu, setMenu] = useState<AncoraMenu | null>(null);
  const [autonomo, setAutonomo] = useState(autonomoInicial ?? dono?.autonomo ?? false);
  const [resolucao, setResolucao] = useState<Resolucao>("parada");
  const [assumindo, setAssumindo] = useState<"parada" | "salvando" | "erro">("parada");
  const [assumidoLocal, setAssumidoLocal] = useState(false);
  const caixaCtx = useCaixaConfirmacao();
  const atribuir = useAtribuir(slug);

  const confirmadoDasProps = useCallback(
    (): ConfirmadoConversa => ({
      resolvida,
      resolvidoEm: null,
      responsavel: atribuicao.inicial.responsavel,
      responsavelNome: atribuicao.inicial.responsavelNome,
      departamento: atribuicao.inicial.departamento,
      departamentoNome: atribuicao.inicial.departamentoNome,
      departamentoSugerido: atribuicao.inicial.departamentoSugerido,
    }),
    // Só para o reset por slug (montagem/troca de conversa); valores lidos são os da troca.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [slug],
  );
  const [confirmado, setConfirmado] = useState<ConfirmadoConversa>(() => ({
    resolvida,
    resolvidoEm: null,
    responsavel: atribuicao.inicial.responsavel,
    responsavelNome: atribuicao.inicial.responsavelNome,
    departamento: atribuicao.inicial.departamento,
    departamentoNome: atribuicao.inicial.departamentoNome,
    departamentoSugerido: atribuicao.inicial.departamentoSugerido,
  }));
  const slugConfirmadoRef = useRef(slug);
  /** Última mensagem de cliente vista nesta conversa (inclusive antes de uma resposta de resolver voltar). */
  const ultimaMsgClienteRef = useRef<string | null>(
    [...messages].reverse().find((m) => !m.fromMe)?.timestamp ?? null,
  );
  useEffect(() => {
    if (slugConfirmadoRef.current !== slug) {
      slugConfirmadoRef.current = slug;
      overlaySigRef.current = "";
      filaMsRef.current = 0;
      ultimaMsgClienteRef.current =
        [...messages].reverse().find((m) => !m.fromMe)?.timestamp ?? null;
      setConfirmado(confirmadoDasProps());
    }
    // messages entra pelo slug novo; o resto vem de confirmadoDasProps.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug, confirmadoDasProps]);

  /** Reconcilia o estado confirmado com a atribuição que o servidor devolveu (nunca presume a mudança). */
  const reconciliarAtribuicao = useCallback(
    (bruta: unknown) => {
      const conf = atribuicaoConfirmadaDe(bruta);
      if (!conf) return;
      setConfirmado((prev) => {
        const responsavel = conf.responsavel !== undefined ? conf.responsavel : prev.responsavel;
        const departamento = conf.departamento !== undefined ? conf.departamento : prev.departamento;
        return {
          ...prev,
          responsavel,
          responsavelNome:
            responsavel === prev.responsavel
              ? prev.responsavelNome
              : responsavel === null
                ? null
                : (atribuicao.equipe.find((p) => p.id === responsavel)?.nome ?? responsavel),
          departamento,
          departamentoNome:
            departamento === prev.departamento
              ? prev.departamentoNome
              : (atribuicao.departamentos.find((d) => d.id === departamento)?.nome ?? null),
          departamentoSugerido: departamento === prev.departamento ? prev.departamentoSugerido : false,
        };
      });
    },
    [atribuicao.departamentos, atribuicao.equipe],
  );

  // Overlay confirmado de OUTRA parte da Caixa (gestão, bulk): vale aqui também, só para este slug.
  // A guarda é a ASSINATURA do overlay, não o máximo agregado: uma fusão pode manter o mesmo
  // confirmadoEmMs (visto@300 no meio) e ainda assim mudar resolução/atribuição (@200) — comparar
  // só o máximo ignoraria a mudança e a tela ficaria no estado velho.
  const overlay = caixaCtx?.overlays[slug];
  const overlaySigRef = useRef("");
  useEffect(() => {
    if (!overlay) return;
    const assinatura = `${overlay.confirmadoEmMs}|${overlay.resolvidoEmMs ?? ""}|${overlay.atribuicaoMs ?? ""}|${overlay.resolvidoEm ?? "∅"}|${overlay.status ?? ""}|${overlay.vistoEm ?? ""}|${JSON.stringify(overlay.atribuicao ?? null)}`;
    if (assinatura === overlaySigRef.current) return;
    overlaySigRef.current = assinatura;
    if (overlay.resolvidoEm !== undefined) {
      setConfirmado((prev) => ({
        ...prev,
        // O corte só vale se o cliente não escreveu depois dele — nem antes de esta resposta chegar.
        resolvida: resolvidaAposConfirmacao(overlay.resolvidoEm ?? null, ultimaMsgClienteRef.current),
        resolvidoEm: overlay.resolvidoEm ?? null,
      }));
    }
    if (overlay.atribuicao) reconciliarAtribuicao({ atribuicao: overlay.atribuicao });
  }, [overlay, reconciliarAtribuicao]);

  /** Mensagem nova do cliente: SEMPRE guardada (mesmo com a conversa aberta) e reabre se passou do corte (risco 1). */
  const aoChegarMensagem = useCallback((m: MessageView) => {
    setRecebeuMensagem(true);
    if (m.fromMe) return;
    if (!ultimaMsgClienteRef.current || m.timestamp > ultimaMsgClienteRef.current) {
      ultimaMsgClienteRef.current = m.timestamp;
    }
    setConfirmado((prev) => {
      if (!prev.resolvida) return prev;
      if (prev.resolvidoEm && m.timestamp <= prev.resolvidoEm) return prev;
      return { ...prev, resolvida: false };
    });
  }, []);

  // Snapshot autoritativo da fila (outra aba resolveu/reabriu, polling, SSE): reconcilia a tela
  // com a MESMA chave, sem esperar trocar de conversa. O snapshot já traz o overlay aplicado.
  const ultimaFila = caixaCtx?.ultimaFila;
  const filaMsRef = useRef(0);
  useEffect(() => {
    const leitura = ultimaFila?.leituraIniciadaEm;
    if (!ultimaFila || leitura === undefined || leitura <= filaMsRef.current) return;
    filaMsRef.current = leitura;
    // Snapshot cuja leitura ANTERIOR à confirmação vigente não sobrescreve a tela
    // (voltar ao chat antes dos 3s da reconciliação adiada, outra aba, etc.).
    const overlayAtual = caixaCtx?.overlays[slug];
    if (overlayAtual && leitura < overlayAtual.confirmadoEmMs) return;
    const conv = ultimaFila.conversas.find((c) => c.slug === slug);
    if (!conv) return;
    const c = confirmadoDeConversa(conv);
    setConfirmado((prev) => ({
      ...prev,
      responsavel: c.responsavel,
      responsavelNome: c.responsavelNome,
      departamento: c.departamento,
      departamentoNome: c.departamentoNome,
      departamentoSugerido: c.departamentoSugerido,
      resolvida: c.resolvida
        ? prev.resolvidoEm
          ? resolvidaAposConfirmacao(prev.resolvidoEm, ultimaMsgClienteRef.current)
          : true
        : false,
      resolvidoEm: c.resolvida ? prev.resolvidoEm : null,
    }));
  }, [ultimaFila, slug]);

  // Props novas da MESMA conversa (refresh do servidor): reconcilia, salvo confirmação local mais nova.
  const propsSig = `${resolvida}|${atribuicao.inicial.responsavel}|${atribuicao.inicial.responsavelNome}|${atribuicao.inicial.departamento}|${atribuicao.inicial.departamentoNome}|${atribuicao.inicial.departamentoSugerido}`;
  const propsSigRef = useRef(propsSig);
  const propsAplicadoEmRef = useRef(Date.now());
  useEffect(() => {
    if (propsSigRef.current === propsSig) return;
    propsSigRef.current = propsSig;
    const overlayAtual = caixaCtx?.overlays[slug];
    if (overlayAtual && overlayAtual.confirmadoEmMs > propsAplicadoEmRef.current) return;
    propsAplicadoEmRef.current = Date.now();
    setConfirmado((prev) => ({
      resolvida,
      resolvidoEm: resolvida ? prev.resolvidoEm : null,
      responsavel: atribuicao.inicial.responsavel,
      responsavelNome: atribuicao.inicial.responsavelNome,
      departamento: atribuicao.inicial.departamento,
      departamentoNome: atribuicao.inicial.departamentoNome,
      departamentoSugerido: atribuicao.inicial.departamentoSugerido,
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [propsSig]);
  const [erroAcao, setErroAcao] = useState<string | null>(null);

  useEffect(() => {
    setMenu(null);
    setAutonomo(autonomoInicial ?? dono?.autonomo ?? false);
    setAssumidoLocal(false);
    setAssumindo("parada");
  }, [slug, autonomoInicial, dono?.autonomo]);

  // A delegação também pode partir da fila, sem navegar para esta conversa.
  useEffect(() => {
    const mudou = (evento: Event) => {
      const dados = (evento as CustomEvent<{ chaves: string[]; acao: string | null }>).detail;
      if (!dados?.chaves?.includes(slug) || !dados.acao) return;
      if (dados.acao === "assumir" || dados.acao === "delegar") setAutonomo(false);
      if (dados.acao !== "departamento") setAssumidoLocal(false);
    };
    window.addEventListener("atribuicao:mudou", mudou);
    return () => window.removeEventListener("atribuicao:mudou", mudou);
  }, [slug]);

  // Assumir atribui a conversa para quem clicou e desliga o modo autônomo da IA na rota.
  // Ocupada por outra pessoa, a rota responde 409 com o nome dela: o aviso aparece no
  // banner de ações e o refresh atualiza o responsável exibido — nunca um "Tente de novo" seco.
  const assumir = useCallback(async () => {
    if (assumindo === "salvando" || resolucao === "salvando") return;
    setErroAcao(null);
    setAssumindo("salvando");
    try {
      const r = await atribuir({ acao: "assumir" });
      reconciliarAtribuicao(r);
      if (r.aplicou === false) {
        // Não aplicou (outra pessoa): o que vale é a atribuição devolvida, já reconciliada acima.
        setAssumindo("erro");
        setErroAcao("Esta conversa já está com outra pessoa.");
        return;
      }
      setAssumidoLocal(true);
      setAutonomo(false);
      setAssumindo("parada");
    } catch (e) {
      setAssumindo("erro");
      setErroAcao(mensagemDeErro(e, "Não foi possível assumir esta conversa. Tente de novo."));
      if (e instanceof ErroAtribuicao && e.atribuicao) reconciliarAtribuicao({ atribuicao: e.atribuicao });
    }
  }, [assumindo, resolucao, atribuir, reconciliarAtribuicao]);

  useEffect(() => {
    if (assumindo !== "erro") return;
    const t = setTimeout(() => setAssumindo("parada"), 2500);
    return () => clearTimeout(t);
  }, [assumindo]);

  // Resolver solta a conversa: tira o responsável e a marca como resolvida na triagem (a rota faz os dois).
  // Vale para o dono e para a equipe.
  const resolver = useCallback(async () => {
    if (resolucao === "salvando") return;
    setErroAcao(null);
    setResolucao("salvando");
    try {
      const r = await atribuir({ acao: "resolver" });
      reconciliarAtribuicao(r);
      if (r.resolvidoEm) {
        // Cliente escreveu depois do corte enquanto o POST estava em voo: o sucesso tardio não volta a verde.
        setConfirmado((prev) => ({
          ...prev,
          resolvida: resolvidaAposConfirmacao(r.resolvidoEm ?? null, ultimaMsgClienteRef.current),
          resolvidoEm: r.resolvidoEm ?? null,
        }));
      }
      setAssumidoLocal(false);
      setResolucao("feita");
    } catch (e) {
      setResolucao("erro");
      setErroAcao(mensagemDeErro(e, "Não foi possível resolver a conversa. Tente de novo."));
      if (e instanceof ErroAtribuicao && e.atribuicao) reconciliarAtribuicao({ atribuicao: e.atribuicao });
    }
  }, [resolucao, atribuir, reconciliarAtribuicao]);

  const reabrir = useCallback(async () => {
    if (resolucao === "salvando") return;
    setErroAcao(null);
    setResolucao("salvando");
    try {
      const r = await atribuir({ acao: "reabrir" });
      reconciliarAtribuicao(r);
      setConfirmado((prev) => ({ ...prev, resolvida: false, resolvidoEm: null }));
      setResolucao("parada");
    } catch (e) {
      setResolucao("erro");
      setErroAcao(mensagemDeErro(e, "Não foi possível reabrir a conversa. Tente de novo."));
      if (e instanceof ErroAtribuicao && e.atribuicao) reconciliarAtribuicao({ atribuicao: e.atribuicao });
    }
  }, [resolucao, atribuir, reconciliarAtribuicao]);

  // Verde vem do estado CONFIRMADO (resposta da rota ou prop do servidor), não do transitório de 2,5 s:
  // passado o indicador, resolvida continua resolvida — e mensagem nova (aoChegarMensagem) reabre.
  const verde = confirmado.resolvida;

  useEffect(() => {
    if (resolucao !== "feita" && resolucao !== "erro") return;
    const t = setTimeout(() => setResolucao("parada"), 2500);
    return () => clearTimeout(t);
  }, [resolucao]);

  const painelVisivel = estreito ? sobreposto : aberto;

  // "Meu" vale também logo após assumir, antes de a página voltar do servidor.
  const meu = confirmado.responsavel === atribuicao.eu || assumidoLocal;
  const podeAssumir = podeAssumirConversa({ verde, meu, autonomo });
  /** Atribuição exibida: a confirmada nesta visita por cima da prop do servidor. */
  const inicialEfetivo: AtribuicaoFila = {
    departamento: confirmado.departamento,
    departamentoNome: confirmado.departamentoNome,
    departamentoSugerido: confirmado.departamentoSugerido,
    responsavel: confirmado.responsavel,
    responsavelNome: confirmado.responsavelNome,
  };

  const acoesComposer = verde ? (
    <>
      <span
        role="status"
        className="inline-flex h-8 items-center gap-1.5 rounded-control border border-ok/30 bg-ok/10 px-2.5 text-[12.5px] font-medium text-ok"
        title="Conversa resolvida. Volta para a fila se o cliente escrever de novo."
      >
        <Icone nome="check" tamanho={14} />
        Resolvida
      </span>
      <Button
        size="sm"
        variant="ghost"
        onClick={reabrir}
        loading={resolucao === "salvando"}
        title="Reabrir conversa manualmente"
      >
        Reabrir
      </Button>
    </>
  ) : podeAssumir ? (
    <>
      <Button
        size="sm"
        variant="atencao"
        onClick={() => void assumir()}
        loading={assumindo === "salvando"}
        disabled={resolucao === "salvando"}
        title={
          autonomo
            ? "Assumir o atendimento e desligar a IA autônoma nesta conversa"
            : "Assumir o atendimento desta conversa"
        }
      >
        {assumindo !== "salvando" && <Icone nome="user" tamanho={14} />}
        {assumindo === "erro" ? "Tente de novo" : "Assumir atendimento"}
      </Button>
      <Button
        size="sm"
        variant="ghost"
        onClick={resolver}
        loading={resolucao === "salvando"}
        disabled={assumindo === "salvando"}
        title="Marcar como resolvida sem assumir"
      >
        {resolucao !== "salvando" && <Icone nome="check" tamanho={14} />}
        {resolucao === "erro" ? "Tente de novo" : "Resolver"}
      </Button>
    </>
  ) : (
    <Button
      size="sm"
      variant="atencao"
      onClick={resolver}
      loading={resolucao === "salvando"}
      title="Marcar como resolvida e soltar o responsável"
    >
      {resolucao !== "salvando" && <Icone nome="check" tamanho={14} />}
      {resolucao === "erro" ? "Tente de novo" : "Resolver"}
    </Button>
  );

  const naFila = menu ? ultimaFila?.conversas.find((c) => c.slug === slug) : null;
  const acoes = (
    <>
      {dono && (
        <span
          className="inline-flex h-[22px] shrink-0 items-center whitespace-nowrap rounded-tag px-2 text-[12px] font-medium text-fg-dim shadow-[inset_0_0_0_1px_var(--color-line-2)] max-[1180px]:hidden"
          title={autonomo ? "A IA envia direto nesta conversa" : "A IA mostra o texto e espera o seu OK antes de enviar"}
        >
          {autonomo ? "autônomo" : "com confirmação"}
        </span>
      )}
      <BotaoOpcoes variante="top" slug={slug} rotulo={`Opções de ${groupName}`} abrir={setMenu} />
      <IconButton
        size="sm"
        data-alterna-painel
        aria-pressed={painelVisivel}
        active={painelVisivel}
        onClick={alternarPainel}
        title="Painel do cliente"
        aria-label={painelVisivel ? "Fechar o painel do cliente" : "Abrir o painel do cliente"}
        className="max-[860px]:h-10 max-[860px]:w-10"
      >
        <Icone nome="panel" />
      </IconButton>
    </>
  );

  return (
    <div className="relative flex min-h-0 min-w-0 flex-1">
      <section aria-label={`Conversa com ${groupName}`} className="flex min-h-0 min-w-0 flex-1 flex-col">
        {erroAcao && (
          <div role="alert" className="flex items-center justify-between gap-2 border-b border-danger/30 bg-danger-bg px-5 py-1.5 text-[12px] text-danger max-[860px]:px-3">
            <span>{erroAcao}</span>
            <button type="button" onClick={() => setErroAcao(null)} className="shrink-0 underline underline-offset-2">
              Fechar
            </button>
          </div>
        )}
        <Timeline
          key={chaveLocal}
          chaveLocal={chaveLocal}
          leitor={leitor}
          aguardando={aguardando}
          slug={slug}
          jidReserva={jidReserva}
          groupName={groupName}
          messages={messages}
          ultimoAtendimentoInicial={ultimoAtendimento}
          total={total}
          agoraInicial={agora}
          loginAtendente={rotas.modo === "atendimento" ? atribuicao.eu : null}
          draft={draft}
          onPedirResumo={dono ? pedirResumo : undefined}
          lastSeenInicial={lastSeenInicial}
          participantes={painel.pessoas.map((p) => ({ id: p.id, nome: p.nome, jid: p.jid }))}
          copilotoInicial={painel.dono?.copiloto}
          aoChegarMensagem={aoChegarMensagem}
          atendenteNome={inicialEfetivo.responsavelNome ?? (dono ? loginAtual : null)}
          departamentoNome={inicialEfetivo.departamentoNome}
          variaveisResposta={variaveisDeResposta(painel.veiculos)}
          acoesComposer={acoesComposer}
          linhaInfo={linhaInfo}
          cabecalho={{ avatarPath: painel.avatarPath, tipo: painel.tipo, pessoas: painel.pessoas.length, acoes, abrirMenu: setMenu }}
          gestao={
            <AtribuicaoConversa
              slug={slug}
              eu={atribuicao.eu}
              inicial={inicialEfetivo}
              departamentos={atribuicao.departamentos}
              equipe={atribuicao.equipe}
              ultimoAtendimento={atendimentoParaLeitor(ultimoAtendimento, leitor)}
              autonomo={autonomo}
              assumidoLocal={assumidoLocal}
              resolvida={verde}
              // No celular, Assumir/Resolver/Reabrir moram no painel de gestão expansível
              // (a cópia do compositor fica só no desktop, para a barra dele não virar 2 linhas).
              acoes={<div className="flex flex-wrap items-center gap-1.5 min-[861px]:hidden">{acoesComposer}</div>}
            />
          }
        />
      </section>
      {menu && (
        <MenuConversa
          key={slug}
          ancora={menu}
          conversa={{
            slug,
            nome: groupName,
            responsavel: meu ? atribuicao.eu : confirmado.responsavel,
            resolvida: verde,
            naoLida: Boolean(naFila?.naoLidas || naFila?.markedUnread || ultimaFila?.esperando.some((e) => e.slug === slug && e.temNova)),
            adiadaAte: naFila ? naFila.snoozedUntil ?? null : snoozedUntilInicial,
            silenciada: naFila?.silenciadaNoPainel ?? dono?.silenciado ?? false,
            etiquetas: naFila?.etiquetas ?? dono?.etiquetas ?? [],
          }}
          dados={atribuicao}
          conhecidas={dono?.conhecidas ?? []}
          fechar={() => setMenu(null)}
        />
      )}
      {!aguardando && <PainelCliente
        dados={painel}
        aberto={aberto}
        sobreposto={sobreposto}
        agora={agora}
        onFechar={fecharSobreposto}
        onDraft={dono || copilotoLiberado ? pushDraft : undefined}
        onSalvo={() => router.refresh()}
        pedidoResumo={pedidoResumo}
        copilotoLiberado={copilotoLiberado}
        eu={atribuicao.eu}
      />}
    </div>
  );
}
