import type { Metadata } from "next";
import { CabecalhoPagina, Card, CorpoPagina, Grade12, Segmentado, Icone } from "@/app/components/ui";
import { montarDashboardAtual } from "@/lib/dashboard-atual";
import { conversasDaRequisicao } from "@/lib/caixa-dados";
import { sinaisDoDia } from "@/lib/hoje";
import { buildInbox } from "@/lib/inbox";
import { PERIODOS, periodoDe, rodapesDosIndicadores } from "@/lib/painel";
import { painelAtual } from "@/lib/painel-atual";
import { readTriage } from "@/lib/triage";
import {
  Barrinhas,
  EscalaCalor,
  FaixasResposta,
  Indicador,
  MaisAtivos,
  MapaCalor,
  QuemRespondeuRosca,
  TempoGrande,
} from "./Blocos";
import { DashboardView } from "./DashboardView";
import { GraficoLinha } from "./Graficos";
import { RelatoriosEquipeCard } from "./RelatoriosEquipeCard";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Painel" };

const numero = new Intl.NumberFormat("pt-BR");
const umaCasa = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1 });
/** Barrinhas dos indicadores: as duas últimas semanas. */
const BARRINHAS = 14;

/** Como o atendimento anda: volume, velocidade e quem responde. */
export default async function PainelPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const periodo = periodoDe((await searchParams).periodo);
  const grupos = await conversasDaRequisicao();
  const [p, dados, inbox, triagem] = await Promise.all([
    painelAtual(periodo),
    montarDashboardAtual(),
    buildInbox({ grupos, priorizarNovas: true }),
    readTriage(),
  ]);
  const rodapes = rodapesDosIndicadores(p);
  const sinais = sinaisDoDia(inbox, Date.now(), {
    sinaisIgnorados: triagem.sinaisIgnorados,
    muted: triagem.muted,
  });
  const fotos = Object.fromEntries(grupos.map((g) => [g.slug, g.avatarPath]));
  const dias = `${periodo} dias`;

  return (
    <CorpoPagina>
      <CabecalhoPagina
        titulo="Painel"
        subtitulo="Como o atendimento anda: volume, velocidade e quem responde."
        acoes={
          <Segmentado
            rotulo="Período"
            valor={String(periodo)}
            opcoes={PERIODOS.map((n) => ({ valor: String(n), rotulo: `${n} dias`, href: `/dashboard?periodo=${n}` }))}
          />
        }
      />
      <Grade12 className="max-[860px]:gap-3.5">
        <Card largura="p" altura="compacta" icone={<Icone nome="chat" />} titulo="Mensagens recebidas" meta={dias}>
          <Indicador
            grande={numero.format(p.recebidas.total)}
            rodape={rodapes.recebidas}
            barras={<Barrinhas valores={p.recebidas.serie.slice(-BARRINHAS)} cor="var(--color-accent)" />}
          />
        </Card>
        <Card largura="p" altura="compacta" icone={<Icone nome="clock" />} titulo="Primeira resposta" meta="mediana">
          <Indicador
            grande={<TempoGrande ms={p.primeiraResposta.medianaMs} />}
            rodape={rodapes.resposta}
            barras={
              <Barrinhas valores={p.primeiraResposta.serieMediana.slice(-BARRINHAS).map((v) => v ?? 0)} cor="var(--color-ok)" />
            }
          />
        </Card>

        <Card
          largura="g"
          altura="padrao"
          icone={<Icone nome="activity" />}
          titulo="Volume de mensagens"
          meta="recebidas por dia"
          acoes={
            <span className="flex gap-3.5 text-[12px] text-fg-faint max-[860px]:hidden">
              <span className="inline-flex items-center gap-1.5">
                <i aria-hidden className="inline-block w-3.5 border-t-2 border-accent" />
                últimos {dias}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <i aria-hidden className="inline-block w-3.5 border-t-2 border-dashed border-fg-mute" />
                {dias} antes
              </span>
            </span>
          }
        >
          <GraficoLinha atual={p.recebidas.serie} anterior={p.recebidas.serieAnterior} dias={p.dias} periodo={periodo} />
        </Card>
        <Card largura="p" altura="padrao" icone={<Icone nome="clock" />} titulo="Tempo da primeira resposta" meta={dias}>
          <FaixasResposta faixas={p.faixas} total={p.primeiraResposta.total} />
        </Card>

        <Card largura="p" altura="padrao" icone={<Icone nome="users" />} titulo="Quem respondeu" meta={dias}>
          <QuemRespondeuRosca quem={p.quem} />
        </Card>
        <Card largura="p" altura="padrao" icone={<Icone nome="flag" />} titulo="Clientes mais ativos" meta={`mensagens, ${dias}`}>
          <MaisAtivos itens={p.maisAtivos} />
        </Card>

        <Card
          largura="inteiro"
          icone={<Icone nome="grid-heat" />}
          titulo="Quando os clientes escrevem"
          meta={<span className="max-[860px]:hidden">mensagens por hora, últimos {dias}</span>}
          acoes={<EscalaCalor />}
        >
          <MapaCalor calor={p.calor} />
        </Card>

        <RelatoriosEquipeCard periodo={periodo} />

        {dados.porLinha && dados.porLinha.length > 1 && (
          <Card largura="inteiro" icone={<Icone nome="phone" />} titulo="Volume por linha" meta="mensagens de cliente, últimos 30 dias">
            <ul className="flex flex-col divide-y divide-line">
              {dados.porLinha.map((l) => (
                <li key={l.linha} className="flex items-baseline justify-between gap-3 py-2 text-[13.5px]">
                  <span className="font-medium text-fg">{l.rotulo}</span>
                  <span className="font-mono tabular-nums text-fg-dim">
                    {numero.format(l.msgsCliente30d)} {l.msgsCliente30d === 1 ? "mensagem" : "mensagens"} · {l.clientes}{" "}
                    {l.clientes === 1 ? "cliente" : "clientes"}
                  </span>
                </li>
              ))}
            </ul>
          </Card>
        )}

        <DashboardView dados={dados} sinais={sinais} fotos={fotos} sla={p.slaPorDepartamento} />
      </Grade12>
    </CorpoPagina>
  );
}
