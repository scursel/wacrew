"use client";

import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import type { DadosFila } from "@/lib/caixa";
import { mensagemDeErro } from "@/lib/equipe/erro-atribuicao";
import { instanteLongo } from "@/lib/formatar-data";
import { EditorEtiquetas } from "../Etiqueta";
import { checarSessao, useRotas } from "../RotasPainel";
import { Button, Select } from "../ui";
import { type AncoraMenu, DialogoCaixa, MenuContexto, type OpcaoMenu } from "../ui/MenuContexto";
import { type CorpoAtribuicao, FormularioDelegacao, useAtribuir } from "./AtribuicaoConversa";
import { registrarVisto, useCaixaConfirmacao } from "./contexto-caixa";

export interface ConversaDoMenu {
  slug: string;
  nome: string;
  responsavel: string | null;
  resolvida: boolean;
  naoLida: boolean;
  adiadaAte: string | null;
  silenciada: boolean;
  etiquetas: string[];
}

const titulos = {
  resolver: "Resolver conversa?",
  soltar: "Soltar atendimento?",
  delegar: "Delegar atendimento",
  adiar: "Adiar conversa",
  silenciar: "Silenciar conversa?",
  etiquetas: "Editar etiquetas",
};

function dataRetomada(opcao: string, custom: string) {
  if (opcao === "hora") return new Date(Date.now() + 3_600_000);
  if (opcao === "outra") return new Date(custom);
  const d = new Date();
  d.setDate(d.getDate() + (opcao === "amanha" ? 1 : (8 - d.getDay()) % 7 || 7));
  d.setHours(9, 0, 0, 0);
  return d;
}

export function MenuConversa({
  conversa: c,
  ancora,
  dados,
  conhecidas,
  fechar,
}: {
  conversa: ConversaDoMenu;
  ancora: AncoraMenu;
  dados: Pick<DadosFila, "eu" | "departamentos" | "equipe">;
  conhecidas: string[];
  fechar: () => void;
}) {
  const router = useRouter();
  const rotas = useRotas();
  const caixa = useCaixaConfirmacao();
  const atribuir = useAtribuir(c.slug);
  const [painel, setPainel] = useState<keyof typeof titulos | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [retomar, setRetomar] = useState("hora");
  const idRetomar = useId();
  const [outraData, setOutraData] = useState("");
  const equipe = (dados.equipe ?? []).filter((p) => p.id !== c.responsavel && p.id !== dados.eu);

  async function executar(acao: () => Promise<void>) {
    if (ocupado) return;
    setErro(null);
    setOcupado(true);
    try {
      await acao();
      fechar();
    } catch (e) {
      setErro(mensagemDeErro(e, "Não foi possível salvar. Confira a conexão e tente de novo."));
    } finally {
      setOcupado(false);
    }
  }

  const atendimento = (corpo: CorpoAtribuicao) =>
    executar(async () => {
      const resultado = await atribuir(corpo);
      if (resultado.aplicou === false) throw new Error("A conversa já mudou. Confira o responsável atual.");
    });

  const triagem = (action: "muted" | "snooze" | "markedUnread", value: boolean | string | null) =>
    executar(async () => {
      const res = checarSessao(
        await fetch("/api/triage", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action, slug: c.slug, value }),
        }),
        rotas,
      );
      const d = await res.json().catch(() => null);
      if (!res.ok || !d?.ok) throw new Error("Não foi possível atualizar a conversa. Tente de novo.");
      router.refresh();
    });
  const marcarLida = () =>
    executar(async () => {
      const confirmado = await registrarVisto(c.slug, rotas);
      caixa?.confirmarVarias(confirmado);
    });

  const opcoes: OpcaoMenu[] = [];
  if (c.resolvida) {
    opcoes.push({ icone: "history", rotulo: "Reabrir conversa", executar: () => atendimento({ acao: "reabrir" }) });
  } else {
    if (!c.responsavel)
      opcoes.push({ icone: "user", rotulo: "Assumir atendimento", executar: () => atendimento({ acao: "assumir" }) });
    if (equipe.length) opcoes.push({ icone: "user-plus", rotulo: "Delegar…", executar: () => setPainel("delegar") });
    if (c.responsavel === dados.eu)
      opcoes.push({ icone: "users", rotulo: "Soltar atendimento…", executar: () => setPainel("soltar") });
    opcoes.push({ icone: "check", rotulo: "Resolver conversa…", executar: () => setPainel("resolver") });
  }
  if (rotas.modo === "dono") {
    opcoes.push({
      icone: "chat",
      rotulo: c.naoLida ? "Marcar como lida" : "Marcar como não lida",
      separar: true,
      executar: c.naoLida ? marcarLida : () => triagem("markedUnread", true),
    });
    if (!c.resolvida)
      opcoes.push({
        icone: "clock",
        rotulo: c.adiadaAte ? "Remover adiamento" : "Adiar conversa…",
        executar: c.adiadaAte ? () => triagem("snooze", null) : () => setPainel("adiar"),
      });
    opcoes.push({
      icone: c.silenciada ? "bell" : "mute",
      rotulo: c.silenciada ? "Deixar de silenciar" : "Silenciar…",
      executar: c.silenciada ? () => triagem("muted", false) : () => setPainel("silenciar"),
    });
    opcoes.push({ icone: "tag", rotulo: "Editar etiquetas…", executar: () => setPainel("etiquetas") });
  }

  if (!painel && !erro && !ocupado) {
    const trecho = rotas.modo === "dono" && c.adiadaAte ? `Adiada até ${instanteLongo(c.adiadaAte)}` : undefined;
    return <MenuContexto titulo={c.nome} trecho={trecho} ancora={ancora} opcoes={opcoes} fechar={fechar} />;
  }

  function confirmar() {
    if (painel === "soltar" || painel === "resolver") return atendimento({ acao: painel });
    if (painel === "silenciar") return triagem("muted", true);
    if (painel === "adiar") {
      const data = dataRetomada(retomar, outraData);
      if (!(data.getTime() > Date.now())) {
        setErro("Escolha uma data e hora no futuro.");
        return;
      }
      return triagem("snooze", data.toISOString());
    }
  }

  return (
    <DialogoCaixa titulo={painel ? titulos[painel] : c.nome} fechar={fechar} ocupado={ocupado}>
      {painel && <p className="mb-3 text-sm font-medium text-accent">{c.nome}</p>}
      {painel === "delegar" ? (
        <FormularioDelegacao
          slug={c.slug}
          equipe={equipe}
          departamentos={dados.departamentos}
          ocupado={ocupado}
          executar={atendimento}
        />
      ) : painel === "etiquetas" ? (
        <EditorEtiquetas
          emDialogo
          slug={c.slug}
          atuais={c.etiquetas}
          conhecidas={conhecidas}
          onFechar={fechar}
          onSalvo={() => {
            router.refresh();
            fechar();
          }}
        />
      ) : painel ? (
        <form
          className="flex flex-col gap-3 text-sm text-fg-dim"
          onSubmit={(e) => {
            e.preventDefault();
            void confirmar();
          }}
        >
          {painel === "resolver" && <p>A conversa sairá de Esperando e o responsável será liberado.</p>}
          {painel === "soltar" && <p>A conversa ficará sem responsável.</p>}
          {painel === "silenciar" && <p>A conversa sairá de Esperando. Você ainda poderá encontrá-la em Todas.</p>}
          {painel === "adiar" && (
            <>
              <p>Até a retomada, a conversa fica em Adiadas.</p>
              <label htmlFor={idRetomar} className="flex flex-col gap-1">
                Retomar
                <Select id={idRetomar} name="when" value={retomar} onChange={(e) => setRetomar(e.target.value)}>
                  <option value="hora">Em 1 hora</option>
                  <option value="amanha">Amanhã às 9h</option>
                  <option value="segunda">Próxima segunda às 9h</option>
                  <option value="outra">Escolher data e hora</option>
                </Select>
              </label>
              {retomar === "outra" && (
                <input
                  type="datetime-local"
                  aria-label="Data e hora de retomada"
                  required
                  value={outraData}
                  onChange={(e) => setOutraData(e.target.value)}
                  className="w-full rounded-control border border-line-2 bg-surface-2 p-2 text-fg"
                />
              )}
            </>
          )}
          <div className="mt-1 flex justify-end gap-2">
            <Button type="button" variant="ghost" data-cancel onClick={fechar} disabled={ocupado}>
              Cancelar
            </Button>
            <Button type="submit" loading={ocupado}>
              {{ resolver: "Resolver", soltar: "Soltar", adiar: "Adiar", silenciar: "Silenciar" }[painel]}
            </Button>
          </div>
        </form>
      ) : ocupado ? (
        <p role="status" className="text-sm">
          Atualizando conversa…
        </p>
      ) : null}
      {erro && (
        <p role="alert" className="mt-2 text-sm text-danger">
          {erro}
        </p>
      )}
    </DialogoCaixa>
  );
}
