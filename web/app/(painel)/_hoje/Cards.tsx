"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { AnelEspera, Avatar, Badge, Button, Card, cn, Contador, Etiqueta, IconButton, Icone, Textarea } from "@/app/components/ui";
import { tipoPeloSlug } from "@/lib/aparencia";
import type { DadosHoje } from "@/lib/hoje-atual";
import type { TomSinal } from "@/lib/hoje";
import { rotasPainel } from "@/lib/rotas-painel";
import { LinkRodape } from "./LinkBotao";
import { removerSinal, restaurarSinal } from "@/lib/robustez-painel";
import { FOCO, Linha, Texto, Vazio } from "./pecas";

const rotas = rotasPainel("dono");
const foto = (avatarPath: string | null) => (avatarPath ? rotas.midia(avatarPath) : null);

/** Quem está esperando resposta, o mais antigo primeiro (a mesma régua da Caixa). */
export function CardEsperando({ esperando }: { esperando: DadosHoje["esperando"] }) {
  return (
    <Card
      largura="g"
      altura="padrao"
      icone={<Icone nome="inbox" />}
      titulo="Esperando você"
      meta="novas no topo · maior espera"
      rodape={
        <>
          <span className="font-mono tabular-nums">
            {esperando.total} no total · {esperando.acimaDe4h} há mais de 4 h
            {esperando.paradas > 0 && ` · ${esperando.paradas} parados há mais de 7 dias`}
          </span>
          <LinkRodape href="/inbox">Ver na caixa</LinkRodape>
        </>
      }
    >
      {esperando.porLinha && esperando.porLinha.length > 1 && (
        <div className="flex flex-wrap gap-1.5 pb-3">
          {esperando.porLinha.map((l) => (
            <span
              key={l.linha}
              title={`${l.total} esperando há menos de 7 dias · ${l.acimaDe4h} há mais de 4 h`}
              className="inline-flex h-6 items-center rounded-[5px] border border-line-2 px-1.5 font-mono text-[11.5px] tabular-nums text-fg-dim"
            >
              {l.rotulo}: {l.total}
              {l.acimaDe4h > 0 ? ` · ${l.acimaDe4h} >4h` : ""}
            </span>
          ))}
        </div>
      )}
      {esperando.linhas.length === 0 ? (
        <Vazio titulo="Ninguém esperando resposta">
          Quando um cliente escrever e ficar sem resposta, ele aparece aqui, o mais antigo primeiro.
        </Vazio>
      ) : (
        esperando.linhas.map((l) => (
          <Linha key={l.slug} href={rotas.chat(l.slug)}>
            <Avatar nome={l.nome} tipo={tipoPeloSlug(l.slug)} fotoUrl={foto(l.avatarPath)} tamanho="sm" />
            <Texto
              titulo={
                <>
                  <span className="truncate">{l.nome}</span>
                  {l.mencao ? (
                    <Badge variant="accent" className="h-5 px-1.5 text-[11.5px]">
                      menção
                    </Badge>
                  ) : (
                    l.etiqueta && <Etiqueta nome={l.etiqueta} tamanho="sm" />
                  )}
                </>
              }
              apoio={l.previa ? `${l.quem}: ${l.previa}` : l.quem}
            />
            <span className="flex shrink-0 flex-col items-end gap-1.5">
              <AnelEspera ms={l.waitingMs} nova={l.temNova} />
              <Contador n={l.naoLidas} destaque={l.mencao} tom={l.temNova ? "ok" : undefined} />
            </span>
          </Linha>
        ))
      )}
    </Card>
  );
}

const VARIANTE_TOM: Record<TomSinal, "danger" | "warn" | "neutral"> = { perigo: "danger", atencao: "warn", neutro: "neutral" };

async function postarTriagem(action: "resolved" | "muted" | "ignorarSinal", slug: string, value: string | boolean) {
  const res = await fetch("/api/triage", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, slug, value }),
  });
  // fetch não lança em HTTP 500: sem esta checagem a UI otimista sumia com o item e a falha era silenciosa.
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
}

/** Quem espera há mais de 24 h: o que pede uma decisão hoje. */
export function CardSinais({ sinais }: { sinais: DadosHoje["sinais"] }) {
  const [itens, setItens] = useState(sinais.itens);
  const [removidos, setRemovidos] = useState(0);
  const [erro, setErro] = useState("");

  useEffect(() => {
    setItens(sinais.itens);
    setRemovidos(0);
    setErro("");
  }, [sinais.itens]);

  async function ignorarSinal(s: DadosHoje["sinais"]["itens"][number]) {
    const r = removerSinal(itens, s.chave);
    if (!r.removido) return;
    setItens(r.lista);
    setRemovidos((n) => n + 1);
    setErro("");
    try {
      if (s.chave.endsWith("|espera")) {
        await postarTriagem("resolved", s.slug, new Date().toISOString());
      }
      await postarTriagem("ignorarSinal", s.chave, true);
    } catch {
      // Falha nunca silenciosa: devolve só este item (sem atropelar outros resolvidos no meio).
      setItens((prev) => restaurarSinal(prev, s));
      setRemovidos((n) => Math.max(0, n - 1));
      setErro("Não foi possível ignorar o sinal. Tente de novo.");
    }
  }

  async function silenciarConversa(slug: string) {
    const anterior = itens;
    const qtd = itens.filter((item) => item.slug === slug).length;
    setItens((prev) => prev.filter((item) => item.slug !== slug));
    if (qtd > 0) setRemovidos((n) => n + qtd);
    setErro("");
    try {
      await postarTriagem("muted", slug, true);
    } catch {
      setItens(anterior);
      if (qtd > 0) setRemovidos((n) => Math.max(0, n - qtd));
      setErro("Não foi possível silenciar a conversa. Tente de novo.");
    }
  }

  const totalExibido = itens.length === 0 ? 0 : Math.max(itens.length, sinais.total - removidos);

  return (
    <Card
      largura="p"
      altura="padrao"
      icone={<Icone nome="flag" />}
      titulo="Sinais"
      meta={<span className="font-mono tabular-nums">{totalExibido}</span>}
      rodape={
        <>
          <span>quem espera há mais de 24 h</span>
          <LinkRodape href="/dashboard#sinais">Ver no painel</LinkRodape>
        </>
      }
    >
      {erro && (
        <p role="alert" className="pb-2 text-[12.5px] text-danger">
          {erro}
        </p>
      )}
      {itens.length === 0 ? (
        <Vazio titulo="Nada pedindo decisão">Ninguém sem resposta há mais de 24 h.</Vazio>
      ) : (
        itens.map((s) => (
          <Linha key={s.chave} className="gap-2">
            <Link href={rotas.chat(s.slug)} className={cn("group flex min-w-0 flex-1 items-center gap-3 py-1", FOCO)}>
              <Avatar nome={s.nome} tipo={tipoPeloSlug(s.slug)} fotoUrl={foto(s.avatarPath)} tamanho="sm" />
              <Texto titulo={<span className="truncate">{s.nome}</span>} apoio={s.explicacao} />
              <Badge variant={VARIANTE_TOM[s.tom]}>{s.texto}</Badge>
            </Link>
            <span className="flex shrink-0 items-center gap-0.5">
              <IconButton
                size="sm"
                title="Ignorar este sinal"
                aria-label={`Ignorar sinal de ${s.nome}`}
                onClick={() => void ignorarSinal(s)}
                className="h-7 w-7 text-fg-faint hover:text-fg max-[860px]:h-10 max-[860px]:w-10"
              >
                <Icone nome="x" tamanho={14} />
              </IconButton>
              <IconButton
                size="sm"
                title="Silenciar conversa (ocultar de Sinais e da Caixa)"
                aria-label={`Silenciar conversa ${s.nome}`}
                onClick={() => void silenciarConversa(s.slug)}
                className="h-7 w-7 text-fg-faint hover:text-fg max-[860px]:h-10 max-[860px]:w-10"
              >
                <Icone nome="mute" tamanho={14} />
              </IconButton>
            </span>
          </Linha>
        ))
      )}
    </Card>
  );
}

/** Pós-venda vencendo esta semana: revisar 1-a-1 e aprovar (nunca em massa). */
export function CardPosVenda({ posVenda }: { posVenda: DadosHoje["posVenda"] }) {
  const [revisandoId, setRevisandoId] = useState<string | null>(null);
  const [textos, setTextos] = useState<Record<string, string>>({});
  const [erro, setErro] = useState("");
  const [salvando, setSalvando] = useState(false);
  const router = useRouter();

  async function chamar(corpo: Record<string, unknown>) {
    setSalvando(true);
    setErro("");
    try {
      const r = await fetch("/api/posvenda", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(corpo),
      });
      const j = (await r.json().catch(() => ({}))) as { error?: string };
      if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
      router.refresh();
    } catch (e) {
      setErro(e instanceof Error ? e.message : "não salvou");
    } finally {
      setSalvando(false);
    }
  }

  return (
    <Card
      largura="p"
      altura="padrao"
      icone={<Icone nome="flag" />}
      titulo="Pós-venda da semana"
      meta={<span className="font-mono tabular-nums">{posVenda.length}</span>}
      rodape={<span>revisão e óleo vencendo — aprovar um a um</span>}
    >
      {posVenda.length === 0 ? (
        <Vazio titulo="Nada vencendo">Nenhuma revisão ou óleo vencendo esta semana.</Vazio>
      ) : (
        <ul className="flex flex-col gap-2">
          {posVenda.map((item) => {
            const chaveItem = `${item.contatoId}:${item.veiculoId}`;
            const aberto = revisandoId === chaveItem;
            return (
              <li key={chaveItem} className="flex flex-col gap-1.5 rounded-control border border-line px-3 py-2">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-[13px] font-medium text-fg">
                    {item.nome} <span className="text-fg-faint">· {item.veiculoRotulo}</span>
                  </span>
                  <span className="shrink-0 text-[12px] capitalize text-fg-dim">{item.servico}</span>
                </div>
                <p className="text-[12px] text-fg-faint">{item.detalhe}</p>
                {item.jobPendenteId ? (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge variant={item.jobPendenteEstado === "agendada" ? "ok" : "warn"}>
                      {item.jobPendenteEstado === "agendada" ? "Aprovado — sai pelo coletor" : "Aguardando aprovação"}
                    </Badge>
                    {item.jobPendenteEstado === "aguardando_aprovacao" && (
                      <Button size="sm" variant="subtle" loading={salvando} onClick={() => void chamar({ acao: "aprovar", jobId: item.jobPendenteId })}>
                        Aprovar envio
                      </Button>
                    )}
                  </div>
                ) : aberto ? (
                  <>
                    <Textarea
                      aria-label="Mensagem do lembrete"
                      rows={3}
                      value={textos[chaveItem] ?? item.textoSugerido}
                      onChange={(e) => setTextos((t) => ({ ...t, [chaveItem]: e.target.value }))}
                    />
                    <div className="flex flex-wrap gap-1.5">
                      <Button
                        size="sm"
                        variant="subtle"
                        loading={salvando}
                        onClick={() =>
                          void chamar({
                            acao: "preparar",
                            contatoId: item.contatoId,
                            veiculoId: item.veiculoId,
                            texto: textos[chaveItem] ?? item.textoSugerido,
                          }).then(() => setRevisandoId(null))
                        }
                      >
                        Preparar para aprovar
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => setRevisandoId(null)}>
                        Voltar
                      </Button>
                    </div>
                  </>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    <Button size="sm" variant="subtle" onClick={() => setRevisandoId(chaveItem)}>
                      Revisar lembrete
                    </Button>
                    <Button size="sm" variant="ghost" loading={salvando} onClick={() => void chamar({ acao: "optout", contatoId: item.contatoId })}>
                      Não lembrar mais
                    </Button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {erro && <p className="text-[12px] text-danger">{erro}</p>}
    </Card>
  );
}

/** Agendamentos dos próximos 7 dias (registro local; Google quando conectado). */
export function CardAgendamentos({ agendamentos }: { agendamentos: DadosHoje["agendamentos"] }) {
  return (
    <Card
      largura="p"
      altura="padrao"
      icone={<Icone nome="clock" />}
      titulo="Agendamentos da semana"
      meta={<span className="font-mono tabular-nums">{agendamentos.length}</span>}
      rodape={
        <>
          <span>serviços marcados das conversas</span>
          <LinkRodape href="/agenda">Ver agenda</LinkRodape>
        </>
      }
    >
      {agendamentos.length === 0 ? (
        <Vazio titulo="Nada marcado">Nenhum serviço agendado para os próximos 7 dias.</Vazio>
      ) : (
        <ul className="flex flex-col gap-1">
          {agendamentos.map((a) => (
            <Linha key={a.id} href={rotas.chat(a.chave)}>
              <Texto
                titulo={
                  <>
                    <span className="truncate">{a.nome}</span>{" "}
                    <span className="text-fg-faint">
                      · {a.servico} ·{" "}
                      {new Date(a.inicio).toLocaleString("pt-BR", {
                        timeZone: "America/Sao_Paulo",
                        weekday: "short",
                        day: "2-digit",
                        month: "short",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                      {a.estado === "local" ? " · só no painel" : ""}
                    </span>
                  </>
                }
              />
            </Linha>
          ))}
        </ul>
      )}
    </Card>
  );
}
