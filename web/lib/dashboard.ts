import type { Role } from './contacts';
import type { EntradaMetrica } from './metricas';

/**
 * Atividade por cliente nos últimos 30 dias: quantas mensagens o cliente
 * mandou e quantas foram no total. Puro: relógio e dados vêm do chamador.
 * (O recorte comercial antigo — plano mensal e entregas de desenvolvimento —
 * saiu do produto; os arquivos em disco, se existirem, não são mais lidos.)
 */

export interface LinhaDashboard {
  slug: string;
  nome: string;
  msgs30d: number;
  msgsCliente30d: number;
  linha?: string;
  linhaRotulo?: string;
}

export interface Dashboard {
  geradoEm: string;
  linhas: LinhaDashboard[];
  totais: { clientes: number };
  /** Volume por linha (multi-linha, fatia 9); presente quando as entradas vêm marcadas por linha. */
  porLinha?: Array<{ linha: string; rotulo: string; clientes: number; msgsCliente30d: number }>;
}

const JANELA_MS = 30 * 24 * 60 * 60_000;

/**
 * Demanda do cliente: mensagem que não é minha nem de alguém do time. Sem papel
 * informado, o que não é meu conta como cliente (a leitura de antes do papel).
 */
export function ehDoCliente(m: { fromMe?: boolean; papel?: Role }): boolean {
  return !m.fromMe && (m.papel ?? 'client') === 'client';
}

export function montarDashboard(entradas: EntradaMetrica[], agoraMs: number): Dashboard {
  const inicio = agoraMs - JANELA_MS;
  const linhas: LinhaDashboard[] = entradas.map((e) => {
    let msgs30d = 0;
    let msgsCliente30d = 0;
    for (const m of e.mensagens) {
      const ts = Date.parse(m.timestamp);
      if (Number.isNaN(ts) || ts < inicio || ts > agoraMs) continue;
      msgs30d++;
      if (ehDoCliente(m)) msgsCliente30d++;
    }
    return { slug: e.slug, nome: e.nome, msgs30d, msgsCliente30d, linha: e.linha, linhaRotulo: e.linhaRotulo };
  });

  linhas.sort((a, b) => b.msgsCliente30d - a.msgsCliente30d || a.slug.localeCompare(b.slug));

  const porLinhaMapa = new Map<string, { linha: string; rotulo: string; clientes: number; msgsCliente30d: number }>();
  for (const l of linhas) {
    if (!l.linha) continue;
    const atual = porLinhaMapa.get(l.linha) ?? { linha: l.linha, rotulo: l.linhaRotulo ?? l.linha, clientes: 0, msgsCliente30d: 0 };
    atual.clientes += 1;
    atual.msgsCliente30d += l.msgsCliente30d;
    porLinhaMapa.set(l.linha, atual);
  }
  const porLinha = [...porLinhaMapa.values()].sort(
    (a, b) => b.msgsCliente30d - a.msgsCliente30d || a.linha.localeCompare(b.linha),
  );

  return {
    geradoEm: new Date(agoraMs).toISOString(),
    linhas,
    totais: { clientes: linhas.length },
    ...(porLinha.length ? { porLinha } : {}),
  };
}

/**
 * Compatibilidade: o servidor MCP importa este símbolo (`explicarSinal`).
 * Os sinais comerciais foram removidos do painel; o único aviso que sobrou
 * é o de cliente esperando resposta há mais de 24 h (tela Hoje/Painel).
 */
export function explicarSinal(_s: string): string {
  return 'cliente esperando resposta há mais de 24 h: responder ou marcar como resolvido na caixa';
}
