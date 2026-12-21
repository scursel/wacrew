"use client";

import { useEffect, useState } from "react";
import { Card, Icone } from "@/app/components/ui";
import type { Periodo } from "@/lib/painel";
import { relatorioEquipeValido } from "@/lib/robustez-painel";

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
    porDepartamento?: Record<string, { total: number; soma: number; media: number; nome?: string }>;
  };
}

export function RelatoriosEquipeCard({ periodo }: { periodo: Periodo }) {
  const [dados, setDados] = useState<RelatorioDados | null>(null);
  const [erro, setErro] = useState(false);

  useEffect(() => {
    let alive = true;
    setDados(null);
    setErro(false);
    fetch(`/api/dashboard/relatorio?periodo=${periodo}`, { cache: "no-store" })
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then((d: RelatorioDados) => {
        if (!alive) return;
        if (!relatorioEquipeValido(d)) throw new Error("relatório inválido");
        setDados(d);
        setErro(false);
      })
      .catch(() => {
        if (alive) setErro(true);
      });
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
        <p className="text-[13px] text-fg-faint">
          {erro ? "Não foi possível carregar as métricas da equipe agora." : "Carregando métricas da equipe…"}
        </p>
      ) : (
        <div className="space-y-4">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[13px]">
              <thead className="border-b border-line text-[11.5px] text-fg-faint">
                <tr>
                  <th className="py-2 pr-3 font-medium">Atendente</th>
                  <th className="px-3 py-2 text-right font-medium">Respostas</th>
                  <th className="px-3 py-2 text-right font-medium">Assumidas</th>
                  <th className="px-3 py-2 text-right font-medium">Delegadas p/</th>
                  <th className="px-3 py-2 text-right font-medium">Resolvidas</th>
                  <th className="px-3 py-2 text-right font-medium" title="Média das notas de avaliação dos clientes (total de respostas)">Avaliação</th>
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
                    <td className="px-3 py-2 text-right font-mono tabular-nums">
                      {a.csatMedio !== null ? (
                        <>
                          {a.csatMedio.toFixed(1).replace(".", ",")}
                          {a.csatTotal > 0 && <span className="text-fg-faint"> ({a.csatTotal})</span>}
                        </>
                      ) : (
                        <span className="text-fg-faint">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {dados.csat.porDepartamento && Object.keys(dados.csat.porDepartamento).length > 0 && (
            <div>
              <p className="text-[11.5px] font-medium text-fg-faint">Avaliação por departamento</p>
              <ul className="mt-1.5 flex flex-col gap-1 text-[13px]">
                {Object.entries(dados.csat.porDepartamento)
                  .sort(([, x], [, y]) => y.media - x.media)
                  .map(([id, v]) => (
                    <li key={id} className="flex items-baseline gap-2">
                      <span className="text-fg">{v.nome ?? id}</span>
                      <span className="font-mono tabular-nums text-fg-dim">{v.media.toFixed(1).replace(".", ",")}</span>
                      <span className="text-fg-faint">
                        {v.total} {v.total === 1 ? "resposta" : "respostas"}
                      </span>
                    </li>
                  ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </Card>
  );
}
