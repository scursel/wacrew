import type { ResultadoBuscaMensagem, ResultadoBuscaVeiculo } from './busca-mensagens';
import type { GroupSummary } from './data';
import type { ModoPainel } from './rotas-painel';

/** A paleta só busca nas mensagens a partir de 2 caracteres. */
export const MIN_BUSCA_MENSAGENS = 2;

/** A paleta vive só no layout do painel do dono; em /atendimento ela não existe. */
export function podeBuscarNasMensagens(modo: ModoPainel, filtro: string): boolean {
  return modo === 'dono' && filtro.trim().length >= MIN_BUSCA_MENSAGENS;
}

/** Evento que abre a paleta já com um texto na busca. */
export function eventoAbrirPaleta(texto: string): CustomEvent<string> {
  return new CustomEvent('cmdk:open', { detail: texto.trim() });
}

/** Texto pedido ao abrir a paleta; o evento simples (`new Event`) abre com a busca vazia. */
export function textoInicialDaPaleta(e: Event): string {
  const detail = (e as CustomEvent<unknown>).detail;
  return typeof detail === 'string' ? detail : '';
}

export function atalhoDaPaleta(plataforma: string): string {
  return /mac|iphone|ipad|ipod/i.test(plataforma) ? '⌘ K' : 'Ctrl K';
}

/**
 * Chave completa da conversa: `<slug>` na linha padrão, `<linha>--<slug>` nas demais.
 * Vale para o ID da opção e para o destino da navegação — o slug puro colide entre
 * linhas (o mesmo "teste" na principal e na oficina). No servidor é o `chaveDoGrupo`
 * de lib/data; aqui vale `chave ?? slug` porque o cliente não lê o registro de linhas
 * (node:fs) e o resumo já traz a chave propagada por listGroups.
 */
export function chaveDaConversa(g: Pick<GroupSummary, 'slug' | 'chave'>): string {
  return g.chave ?? g.slug;
}

export function variasLinhas(grupos: GroupSummary[]): boolean {
  const primeira = grupos.find((g) => g.linha)?.linha;
  return grupos.some((g) => g.linha && g.linha !== primeira);
}

/**
 * Hint da opção de grupo: com mais de uma linha, mostra a linha antes da contagem
 * (distingüe o "teste" da principal do "teste" da oficina). O resumo só carrega o id
 * da linha, não o rótulo legível.
 */
export function hintDoGrupo(g: Pick<GroupSummary, 'linha' | 'messageCount'>, multiLinha: boolean): string {
  const msgs = `${g.messageCount} msg`;
  return multiLinha && g.linha ? `${g.linha} · ${msgs}` : msgs;
}

/** Hits da busca de mensagens/veículos, vinculados à consulta que os gerou. */
export interface HitsDaPaleta {
  q: string;
  msgs: ResultadoBuscaMensagem[];
  veiculos: ResultadoBuscaVeiculo[];
}

/**
 * Só valem hits da consulta atual: com o debounce de 180 ms, a resposta do termo
 * anterior pode chegar depois da troca de texto — e não pode abrir no Enter.
 */
export function hitsDaConsulta(hits: HitsDaPaleta, q: string): Pick<HitsDaPaleta, 'msgs' | 'veiculos'> {
  return hits.q === q ? hits : { msgs: [], veiculos: [] };
}

/** Teto de comandos montados antes dos hits de busca (3 mil grupos travavam a digitação). */
export const MAX_OPCOES_PALETA = 60;

/**
 * Opções agrupadas por seção já com o índice na lista plana, na ordem da primeira
 * ocorrência: o `indexOf` dentro do map era O(n²) com milhares de grupos.
 */
export function agruparPorSecao<C extends { section: string }>(
  opcoes: C[],
): Array<[string, Array<{ c: C; idx: number }>]> {
  const porSecao = new Map<string, Array<{ c: C; idx: number }>>();
  opcoes.forEach((c, idx) => {
    const lista = porSecao.get(c.section);
    if (lista) lista.push({ c, idx });
    else porSecao.set(c.section, [{ c, idx }]);
  });
  return [...porSecao.entries()];
}
