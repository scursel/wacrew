"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Avatar, Badge, Card, cn, IconButton, Pares, Icone } from "@/app/components/ui";
import { tipoPeloSlug } from "@/lib/aparencia";
import type { Dashboard, LinhaDashboard } from "@/lib/dashboard";
import { instanteLongo } from "@/lib/formatar-data";
import type { SinalDoDia, TomSinal } from "@/lib/hoje";
import type { LinhaSlaDepartamento } from "@/lib/painel";
import { rotasPainel } from "@/lib/rotas-painel";
import { FOCO } from "../_hoje/pecas";
import { removerSinal, restaurarSinal } from "@/lib/robustez-painel";

async function postarTriagem(action: "resolved" | "muted" | "ignorarSinal", slug: string, value: string | boolean) {
  const res = await fetch("/api/triage", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, slug, value }),
  });
  // fetch não lança em HTTP 500: sem esta checagem a falha era silenciosa na UI otimista.
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
}

type Coluna = "nome" | "msgs30d";

type Ordem = "asc" | "desc";

const COLUNAS: Array<{ id: Coluna; rotulo: string; direita?: boolean }> = [
  { id: "nome", rotulo: "Cliente" },
  { id: "msgs30d", rotulo: "Msgs 30 d (cliente / total)", direita: true },
];

const VARIANTE_TOM: Record<TomSinal, "danger" | "warn" | "neutral"> = { perigo: "danger", atencao: "warn", neutro: "neutral" };

const rotas = rotasPainel("dono");
/** Sinais visíveis antes de "Ver todos": o resto fica a um clique. */
const SINAIS_INICIAIS = 8;
const numero = new Intl.NumberFormat("pt-BR");

/** Valor comparável por coluna — chave numérica quando faz sentido, string caso contrário. */
function chaveOrdenacao(l: LinhaDashboard, col: Coluna): number | string {
  switch (col) {
    case "nome":
      return l.nome.toLowerCase();
    case "msgs30d":
      // A coluna mostra "cliente / total" e é a metade do cliente que o modelo
      // usa no desempate — ordenar por ela mantém tela e regra juntas.
      return l.msgsCliente30d;
  }
}

/**
 * Quem espera há mais de 24 h (sinais), os totais e a atividade por cliente
 * nos últimos 30 dias, com a tabela ordenável.
 */
export function DashboardView({
  dados,
  sinais,
  fotos,
  sla = [],
}: {
  dados: Dashboard;
  sinais: SinalDoDia[];
  fotos: Record<string, string | null>;
  sla?: LinhaSlaDepartamento[];
}) {
  // null = estado inicial, mantém a ordem que já vem do modelo (montarDashboard):
  // mais mensagens de cliente primeiro, depois slug.
  const [coluna, setColuna] = useState<Coluna | null>(null);
  const [ordem, setOrdem] = useState<Ordem>("asc");
  const [todosSinais, setTodosSinais] = useState(false);
  const [listaSinais, setListaSinais] = useState<SinalDoDia[]>(sinais);
  const [erroSinal, setErroSinal] = useState("");

  useEffect(() => {
    setListaSinais(sinais);
    setErroSinal("");
  }, [sinais]);

  // Quem chega pelo "Ver no painel" do Hoje quer a lista inteira.
  useEffect(() => {
    if (window.location.hash === "#sinais") setTodosSinais(true);
  }, []);

  async function ignorarSinal(s: SinalDoDia) {
    const r = removerSinal(listaSinais, s.chave);
    if (!r.removido) return;
    setListaSinais(r.lista);
    setErroSinal("");
    try {
      if (s.chave.endsWith("|espera")) {
        await postarTriagem("resolved", s.slug, new Date().toISOString());
      }
      await postarTriagem("ignorarSinal", s.chave, true);
    } catch {
      // Falha nunca silenciosa: devolve só este item (não sobrescreve o que já foi resolvido).
      setListaSinais((prev) => restaurarSinal(prev, s));
      setErroSinal("Não foi possível ignorar o sinal. Tente de novo.");
    }
  }

  async function silenciarConversa(slug: string) {
    const anterior = listaSinais;
    setListaSinais((prev) => prev.filter((item) => item.slug !== slug));
    setErroSinal("");
    try {
      await postarTriagem("muted", slug, true);
    } catch {
      setListaSinais(anterior);
      setErroSinal("Não foi possível silenciar a conversa. Tente de novo.");
    }
  }

  function ordenarPor(col: Coluna) {
    if (col === coluna) {
      setOrdem((o) => (o === "asc" ? "desc" : "asc"));
    } else {
      setColuna(col);
      setOrdem("asc");
    }
  }

  const linhas =
    coluna === null
      ? dados.linhas
      : [...dados.linhas].sort((a, b) => {
          const ka = chaveOrdenacao(a, coluna);
          const kb = chaveOrdenacao(b, coluna);
          const cmp = typeof ka === "number" && typeof kb === "number" ? ka - kb : String(ka).localeCompare(String(kb));
          return ordem === "asc" ? cmp : -cmp;
        });

  const foto = (slug: string) => {
    const p = fotos[slug];
    return p ? rotas.midia(p) : null;
  };

  return (
    <>
      <div id="sinais" className="col-span-8 scroll-mt-6 max-[1020px]:col-span-full">
        <Card
          className="h-full"
          icone={<Icone nome="flag" />}
          titulo="Sinais"
          meta={<span className="font-mono tabular-nums">{listaSinais.length}</span>}
          rodape={
            <>
              <span>quem espera há mais de 24 h, o mais grave primeiro</span>
              {listaSinais.length > SINAIS_INICIAIS && (
                <button
                  type="button"
                  aria-expanded={todosSinais}
                  onClick={() => setTodosSinais((t) => !t)}
                  className={cn("ml-auto shrink-0 rounded-[4px] font-medium text-accent hover:underline", FOCO)}
                >
                  {todosSinais ? "Mostrar menos" : `Ver todos os ${listaSinais.length}`}
                </button>
              )}
            </>
          }
        >
          {erroSinal && (
            <p role="alert" className="pb-1 text-[12.5px] text-danger">
              {erroSinal}
            </p>
          )}
          {listaSinais.length === 0 ? (
            <p className="py-6 text-center text-[12.5px] text-fg-faint">
              Ninguém sem resposta há mais de 24 h.
            </p>
          ) : (
            <ul>
              {(todosSinais ? listaSinais : listaSinais.slice(0, SINAIS_INICIAIS)).map((s) => (
                <li
                  key={s.chave}
                  className="flex min-h-[52px] items-center gap-2 border-b border-line py-2 text-fg last:border-b-0"
                >
                  <Link
                    href={rotas.chat(s.slug)}
                    className={cn("group flex min-w-0 flex-1 items-center gap-3", FOCO)}
                  >
                    <Avatar nome={s.nome} tipo={tipoPeloSlug(s.slug)} fotoUrl={foto(s.slug)} tamanho="sm" />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2">
                        <b className="min-w-0 truncate font-medium group-hover:text-accent">{s.nome}</b>
                        <Badge variant={VARIANTE_TOM[s.tom]} className="ml-auto shrink-0">
                          {s.texto}
                        </Badge>
                      </span>
                      <small className="mt-0.5 block text-[12.5px] text-fg-faint">{s.explicacao}</small>
                    </span>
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
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <Card largura="p" icone={<Icone nome="table" />} titulo="Totais" meta="últimos 30 dias" className="self-start">
        <Pares
          className="[&_dd]:font-mono [&_dd]:tabular-nums"
          itens={[
            { rotulo: "Clientes", valor: numero.format(dados.totais.clientes) },
            { rotulo: "Esperando há mais de 24 h", valor: numero.format(listaSinais.length) },
          ]}
        />
      </Card>

      {sla.length > 0 ? (
        <Card largura="inteiro" icone={<Icone nome="clock" />} titulo="SLA por departamento" meta="primeira resposta, minutos de expediente">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] border-separate border-spacing-0 text-[13px] max-[860px]:min-w-0 max-[860px]:text-[12px]">
              <thead>
                <tr>
                  {["Departamento", "Meta", "Respostas", "Dentro da meta", "Estouradas"].map((h, i) => (
                    <th
                      key={h}
                      scope="col"
                      className={cn(
                        "h-[34px] whitespace-nowrap border-b border-line bg-surface-2 px-3.5 text-[12px] font-medium text-fg-dim max-[860px]:whitespace-normal max-[860px]:px-2",
                        i === 0 ? "text-left first:pl-5 max-[860px]:first:pl-3" : "text-right last:pr-5 max-[860px]:last:pr-3",
                      )}
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {sla.map((l) => (
                  <tr key={l.id} className="group/linha hover:[&>td]:bg-surface-2">
                    <td className="h-11 border-b border-line px-3.5 pl-5 font-medium text-fg group-last/linha:border-b-0 max-[860px]:px-2 max-[860px]:pl-3">{l.nome}</td>
                    <td className="h-11 border-b border-line px-3.5 text-right font-mono tabular-nums text-fg-dim group-last/linha:border-b-0 max-[860px]:px-2">
                      {l.metaMin !== null ? `${l.metaMin} min` : "sem meta definida"}
                    </td>
                    <td className="h-11 border-b border-line px-3.5 text-right font-mono tabular-nums text-fg-dim group-last/linha:border-b-0 max-[860px]:px-2">
                      {numero.format(l.total)}
                    </td>
                    <td
                      className={cn(
                        "h-11 border-b border-line px-3.5 text-right font-mono tabular-nums group-last/linha:border-b-0 max-[860px]:px-2",
                        l.pct !== null && l.pct < 80 ? "text-danger" : "text-fg-dim",
                      )}
                    >
                      {l.pct !== null ? `${l.pct}%` : "—"}
                    </td>
                    <td
                      className={cn(
                        "h-11 border-b border-line px-3.5 pr-5 text-right font-mono tabular-nums group-last/linha:border-b-0 max-[860px]:px-2 max-[860px]:pr-3",
                        l.estouradas > 0 ? "text-danger" : "text-fg-dim",
                      )}
                    >
                      {numero.format(l.estouradas)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      ) : (
        <Card largura="inteiro" icone={<Icone nome="clock" />} titulo="SLA por departamento" meta="primeira resposta, minutos de expediente">
          <p className="py-6 text-center text-[12.5px] text-fg-faint">Nenhuma primeira resposta registrada ainda neste período.</p>
        </Card>
      )}

      <Card
        largura="inteiro"
        icone={<Icone nome="package" />}
        titulo="Atividade por cliente"
        meta="últimos 30 dias"
        className="[&>div]:px-0 [&>div]:pb-0"
        rodape={<span className="font-mono tabular-nums">gerado em {instanteLongo(dados.geradoEm)}</span>}
      >
        <div className="overflow-x-auto border-t border-line">
          <table className="w-full min-w-[480px] border-separate border-spacing-0 text-[13px] max-[860px]:min-w-0">
            <thead>
              <tr>
                {COLUNAS.map((c) => {
                  const ativa = c.id === coluna;
                  return (
                    <th
                      key={c.id}
                      scope="col"
                      aria-sort={ativa ? (ordem === "asc" ? "ascending" : "descending") : "none"}
                      className={cn(
                        "h-[38px] whitespace-nowrap border-b border-line bg-surface-2 px-3.5 first:pl-5 last:pr-5",
                        c.direita ? "text-right" : "text-left",
                      )}
                    >
                      <button
                        type="button"
                        onClick={() => ordenarPor(c.id)}
                        className={cn(
                          "inline-flex items-center gap-1 text-[12px] font-medium transition-colors",
                          ativa ? "text-fg" : "text-fg-dim hover:text-fg",
                        )}
                      >
                        {c.rotulo}
                        {ativa && <span aria-hidden>{ordem === "asc" ? "▲" : "▼"}</span>}
                      </button>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {linhas.length === 0 ? (
                <tr>
                  <td colSpan={COLUNAS.length} className="px-5 py-8 text-center text-[12.5px] text-fg-faint">
                    Nenhuma conversa com atividade nos últimos 30 dias ainda.
                  </td>
                </tr>
              ) : (
                linhas.map((l) => (
                  <tr key={l.slug} className="group/linha hover:[&>td]:bg-surface-2">
                    <td className="h-12 border-b border-line px-3.5 pl-5 group-last/linha:border-b-0">
                      <Link href={rotas.chat(l.slug)} className={cn("flex items-center gap-2.5 rounded-[4px] font-medium text-fg hover:text-accent", FOCO)}>
                        <Avatar nome={l.nome} tipo={tipoPeloSlug(l.slug)} fotoUrl={foto(l.slug)} tamanho="sm" />
                        <span className="max-w-[260px] truncate">{l.nome}</span>
                      </Link>
                    </td>
                    <Numero>
                      {numero.format(l.msgsCliente30d)} / {numero.format(l.msgs30d)}
                    </Numero>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Card>
    </>
  );
}

function Numero({ children, ultima }: { children: React.ReactNode; ultima?: boolean }) {
  return (
    <td
      className={cn(
        "h-12 whitespace-nowrap border-b border-line px-3.5 text-right font-mono tabular-nums text-fg-dim group-last/linha:border-b-0",
        ultima && "pr-5",
      )}
    >
      {children}
    </td>
  );
}
