"use client";

import { useEffect, useState } from "react";
import { Card, Icone } from "@/app/components/ui";
import type { Periodo } from "@/lib/painel";

interface AgenteLinha {
  id: string;
  nome: string;
  respostas: number;
  assumidas: number;
  delegacoesRecebidas: number;
  resolvidas: number;
  csatMedio: number | null;
  csatTotal: number;
}

interface RelatorioDados {
  periodoDias: number;
  agentes: AgenteLinha[];
  csat: {
    total: number;
    media: number | null;
    distribuicao: Record<1 | 2 | 3 | 4 | 5, number>;
  };
}

export function RelatoriosEquipeCard({ periodo }: { periodo: Periodo }) {
  const [dados, setDados] = useState<RelatorioDados | null>(null);

  useEffect(() => {
    let alive = true;
    fetch(`/api/dashboard/relatorio?periodo=${periodo}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: RelatorioDados | null) => {
        if (alive && d) setDados(d);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [periodo]);

  return (
    <Card
      largura="inteiro"
      icone={<Icone nome="users" />}
      titulo="Desempenho por atendente"
      meta={`últimos ${periodo} dias`}
      acoes={
        <a
          href={`/api/dashboard/relatorio?periodo=${periodo}&formato=csv`}
          className="inline-flex h-8 items-center rounded-control border border-line bg-surface-2 px-3 text-[12.5px] font-medium text-fg hover:bg-elevated"
        >
          Exportar CSV
        </a>
      }
    >
      {!dados ? (
        <p className="text-[13px] text-fg-faint">Carregando métricas da equipe…</p>
      ) : (
        <div className="space-y-4">
          {/* CSAT fica fora da tela enquanto não houver coleta de avaliação:
              a API (/api/csat e o relatório) continua existindo. */}
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[13px]">
              <thead className="border-b border-line text-[11.5px] text-fg-faint">
                <tr>
                  <th className="py-2 pr-3 font-medium">Atendente</th>
                  <th className="px-3 py-2 text-right font-medium">Respostas</th>
                  <th className="px-3 py-2 text-right font-medium">Assumidas</th>
                  <th className="px-3 py-2 text-right font-medium">Delegadas p/</th>
                  <th className="px-3 py-2 text-right font-medium">Resolvidas</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {dados.agentes.map((a) => (
                  <tr key={a.id}>
                    <td className="py-2 pr-3 font-medium text-fg">{a.nome}</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">{a.respostas}</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">{a.assumidas}</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">{a.delegacoesRecebidas}</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">{a.resolvidas}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </Card>
  );
}
