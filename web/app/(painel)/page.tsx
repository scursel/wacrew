import type { Metadata } from "next";
import { AtalhoPaleta } from "@/app/components/AtalhoPaleta";
import { CabecalhoPagina, CorpoPagina, Grade12, Icone } from "@/app/components/ui";
import { Kbd } from "@/app/components/ui/Kbd";
import { montarHojeAtual } from "@/lib/hoje-atual";
import { Buscar } from "./_hoje/Buscar";
import { CardAgendamentos, CardEsperando, CardPosVenda, CardSinais } from "./_hoje/Cards";
import { CardAgenda, CardIa } from "./_hoje/CardsVivos";
import { Faixa } from "./_hoje/Faixa";
import { LinkBotao } from "./_hoje/LinkBotao";
import { ProvedorHoje } from "./_hoje/ProvedorHoje";
import { FraseDoDia } from "./_hoje/Vivos";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Hoje" };

/** A porta de entrada: quem espera, o que a IA faz, a agenda e o que pede decisão hoje. */
export default async function HojePage() {
  const d = await montarHojeAtual();
  return (
    <ProvedorHoje agoraMs={d.agoraMs}>
      <CorpoPagina>
        <CabecalhoPagina
          titulo={d.data}
          subtitulo={<FraseDoDia esperando={d.esperando.total} />}
          acoes={
            <>
              <Buscar>
                <Icone nome="search" />
                Buscar
                <Kbd className="ml-0.5 max-[860px]:hidden">
                  <AtalhoPaleta />
                </Kbd>
              </Buscar>
              <LinkBotao href="/inbox" variante="tinta">
                <Icone nome="inbox" />
                Abrir caixa
              </LinkBotao>
            </>
          }
        />
        <Faixa d={d} />
        <Grade12 className="max-[860px]:gap-3.5">
          <CardEsperando esperando={d.esperando} />
          <CardAgenda />
          <CardIa ia={d.ia} chats={d.chats} />
          <CardSinais sinais={d.sinais} />
          <CardPosVenda posVenda={d.posVenda} />
          <CardAgendamentos agendamentos={d.agendamentos} />
        </Grade12>
      </CorpoPagina>
    </ProvedorHoje>
  );
}
