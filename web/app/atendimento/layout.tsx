import { redirect } from "next/navigation";
import { AtendimentoSidebar, AvisoDesconectado } from "@/app/components/AtendimentoSidebar";
import { Caixa } from "@/app/components/caixa/Caixa";
import { IdentidadeSessao } from "@/app/components/IdentidadeSessao";
import { RotasPainelProvider } from "@/app/components/RotasPainel";
import { ProvedorTempoReal } from "@/app/components/TempoRealProvider";
import { filaDaEquipe } from "@/lib/caixa-dados";
import { identidadeConta } from "@/lib/equipe/conta";
import { listaDaPagina, paginaDoAtendente } from "@/lib/equipe/pagina";
import { garantirBaseline } from "@/lib/triage-baseline";

export const dynamic = "force-dynamic";

/** A Caixa da equipe: a mesma fila e conversa, só com os chats liberados. */
export default async function AtendimentoLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  await garantirBaseline().catch((e) => console.warn("[baseline]", e));
  const p = await paginaDoAtendente();
  // Dono (ou sessão inválida) não tem área de atendimento.
  if (!p) redirect("/");
  const dados = await filaDaEquipe(p.a.chats, p.canonicoDe, (await listaDaPagina()) ?? [], p.a.usuario.login);
  const caixa = (
    <IdentidadeSessao conta={identidadeConta(p.a.usuario.login, null, p.a.usuario.versao)}>
      <RotasPainelProvider modo="atendimento">
        <div className="relative flex h-dvh overflow-hidden max-[860px]:flex-col-reverse">
          <AtendimentoSidebar nome={p.a.usuario.nome} naoLidas={dados.conversas.filter((c) => c.naoLidas > 0).length} />
          <main className="flex min-h-0 min-w-0 flex-1 flex-col">
            <Caixa dados={dados} aviso={<AvisoDesconectado />}>
              {children}
            </Caixa>
          </main>
        </div>
      </RotasPainelProvider>
    </IdentidadeSessao>
  );
  // O fluxo global /api/events é restrito. A fila da equipe já consulta as rotas do próprio perfil.
  return p.a.usuario.admin ? <ProvedorTempoReal>{caixa}</ProvedorTempoReal> : caixa;
}
