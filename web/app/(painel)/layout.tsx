import { conversasDaRequisicao, contextoAtribuicao, quemOlhaACaixa } from "@/lib/caixa-dados";
import { DONO } from "@/lib/equipe/atribuicoes";
import { quemNoPainel } from "@/lib/equipe/quem";
import { garantirBaseline } from "@/lib/triage-baseline";
import { acharUsuario } from "@/lib/equipe/usuarios";
import { CommandPalette } from "../components/CommandPalette";
import { ProvedorTempoReal } from "../components/TempoRealProvider";
import { Trilho } from "../components/Trilho";

export const dynamic = "force-dynamic";

export default async function PainelLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // Garantia caso o servidor rode sem instrumentation: o corte de ativação existe antes de qualquer leitura.
  await garantirBaseline().catch((e) => console.warn("[baseline]", e));
  const groups = await conversasDaRequisicao();
  const usuario = await nomeNoMenu();
  // Autoria por leitor nos hits de busca da paleta: mesmo critério da Caixa
  // (previaPorLeitor) — donoLogin é sempre o PANEL_USER, eu é quem lê.
  const [quemCaixa, ctx] = await Promise.all([quemOlhaACaixa(), contextoAtribuicao()]);
  const leitorPaleta = {
    eu: quemCaixa.eu,
    donoLogin: process.env.PANEL_USER?.trim() || null,
    equipe: [{ id: DONO, nome: ctx.nomeDono }, ...[...ctx.nomeDe].map(([id, nome]) => ({ id, nome }))],
  };
  return (
    <ProvedorTempoReal>
      {/* Desktop: trilho | conteúdo. Celular: conteúdo em cima, trilho vira barra embaixo. */}
      <div className="relative flex h-dvh overflow-hidden max-[860px]:flex-col-reverse">
        <Trilho groups={groups} usuario={usuario} />
        <main className="flex min-h-0 min-w-0 flex-1 flex-col">{children}</main>
      </div>
      <CommandPalette groups={groups} leitor={leitorPaleta} />
    </ProvedorTempoReal>
  );
}

/** Nome no menu da conta: o do dono ou o da conta com acesso de administrador que entrou. */
async function nomeNoMenu(): Promise<string> {
  const dono = process.env.PANEL_USER?.trim() || "você";
  const quem = await quemNoPainel().catch(() => null);
  if (!quem?.admin) return dono;
  return (await acharUsuario(quem.login))?.nome || quem.login;
}
