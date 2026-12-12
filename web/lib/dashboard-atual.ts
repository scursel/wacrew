import { readGroupsConfig } from './config';
import { type Contacts, buildContacts, numberFromJid, roleOf } from './contacts';
import { type Dashboard, montarDashboard } from './dashboard';
import { type MessageRecord, readGroupRecords } from './data';
import { chaveDe, linhasAtivas } from './linhas';
import type { EntradaMetrica } from './metricas';
import { registroDeLinhas } from './paths';
import { slugify } from './slug';

const CACHE_MS = 60_000;

let cache: { emMs: number; valor: Dashboard } | null = null;

/** Mensagens com o papel de quem mandou: a equipe conversando no grupo não é demanda do cliente. */
function comPapel(registros: MessageRecord[], contatos: Contacts): EntradaMetrica['mensagens'] {
  return registros.map((r) => ({
    timestamp: r.timestamp,
    fromMe: Boolean(r.fromMe),
    papel: roleOf(contatos, numberFromJid(r.sender ?? '')),
  }));
}

/**
 * Monta a atividade por cliente a partir das conversas acompanhadas; cache de
 * 60 s em memória. Exportado à parte da rota (`web/app/api/dashboard/route.ts`)
 * e da fachada (`dsDashboard` em `data-source.ts`) para ambas importarem sem
 * uma depender da outra. O TTL existe porque remontar relê as mensagens de
 * todos os chats — caro.
 */
export async function montarDashboardAtual(): Promise<Dashboard> {
  const agora = Date.now();
  if (cache && agora - cache.emMs < CACHE_MS) return cache.valor;

  const registro = registroDeLinhas();
  const contatos = await buildContacts();
  const entradas: EntradaMetrica[] = [];
  // Uma passada por linha: o groups.config de cada uma, registros pela chave.
  for (const linha of linhasAtivas(registro)) {
    const config = await readGroupsConfig(linha.id).catch(() => []);
    for (const g of config) {
      if (!g.watch) continue;
      const puro = g.slug ?? slugify(g.name);
      const slug = chaveDe(linha.id, puro, registro);
      const registros = await readGroupRecords(slug);
      entradas.push({ slug, nome: g.name, linha: linha.id, linhaRotulo: linha.rotulo, mensagens: comPapel(registros, contatos) });
    }
  }

  const valor = montarDashboard(entradas, agora);
  cache = { emMs: agora, valor };
  return valor;
}
