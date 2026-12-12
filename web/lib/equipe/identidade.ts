import { readdir, stat } from 'node:fs/promises';
import { type Contacts, readContactSidecar } from '../contacts';
import { chaveDe, linhasAtivas } from '../linhas';
import { contactsFileDaLinha, dirDaLinha, registroDeLinhas } from '../paths';

/** Teto de vida de qualquer leitura em cache, mesmo com a chave igual. */
const TTL_MS = 15_000;

/**
 * Cache de módulo para leituras que toda requisição da área repete. Relê
 * quando a chave muda (mtime/tamanho do arquivo) ou quando o TTL vence — o
 * mtime pode repetir, então o TTL é o teto. Chamadas simultâneas dividem a
 * mesma consulta (chave + leitura), registrada antes de qualquer espera;
 * leitura que falhou não fica guardada.
 */
export function cacheComChave<T>(o: {
  chave: () => Promise<string | null>;
  ler: () => Promise<T>;
  ttlMs: number;
  agora?: () => number;
}): () => Promise<T> {
  const agora = o.agora ?? Date.now;
  let atual: { chave: string | null; em: number; valor: Promise<T> } | null = null;
  let pendente: Promise<T> | null = null;
  const consultar = async (): Promise<T> => {
    const chave = await o.chave();
    const t = agora();
    if (atual && atual.chave === chave && t - atual.em < o.ttlMs) return atual.valor;
    const valor = o.ler();
    const entrada = { chave, em: t, valor };
    atual = entrada;
    valor.catch(() => {
      if (atual === entrada) atual = null;
    });
    return valor;
  };
  return () => {
    if (pendente) return pendente;
    const p = consultar();
    pendente = p;
    const solta = () => {
      if (pendente === p) pendente = null;
    };
    p.then(solta, solta);
    return p;
  };
}

async function chaveDeStat(caminho: string): Promise<string | null> {
  try {
    const s = await stat(caminho);
    return `${s.mtimeMs}:${s.size}:${s.ino}`;
  } catch {
    return null;
  }
}

/**
 * Contatos que a autorização usa: só o mapa LID ↔ telefone do sidecar do
 * coletor (é o que decide os irmãos de DM e o destino). Não varre as
 * mensagens de todos os chats, ao contrário do `buildContacts` completo.
 */
function paraContacts(s: Awaited<ReturnType<typeof readContactSidecar>>): Contacts {
  return { names: s.names, ownIds: new Set(), teamIds: new Set(), phones: s.phones, lids: s.lids, hasSidecar: s.hasSidecar };
}

const cachesPorLinha = new Map<string, () => Promise<Contacts>>();

/**
 * Contatos de identidade de UMA linha (o mapa LID↔telefone é por conta):
 * cache próprio por linha, chave = stat do `.contacts.json` dela com o
 * caminho junto (stats de arquivos diferentes não colidem).
 */
export function contatosDeIdentidadeDaLinha(linha: string): Promise<Contacts> {
  let fn = cachesPorLinha.get(linha);
  if (!fn) {
    fn = cacheComChave({
      chave: async () => {
        try {
          const arq = contactsFileDaLinha(linha);
          const s = await chaveDeStat(arq);
          return s ? `${arq}:${s}` : null;
        } catch {
          return null;
        }
      },
      ler: async () => paraContacts(await readContactSidecar(linha)),
      ttlMs: TTL_MS,
    });
    cachesPorLinha.set(linha, fn);
  }
  return fn();
}

/**
 * Contatos de todas as linhas fundidos (comportamento atual com 1 linha):
 * em conflito de id, a padrão vence (fundida por último).
 */
export const contatosDeIdentidade: () => Promise<Contacts> = cacheComChave({
  chave: async () => {
    const partes: Array<string | null> = [];
    for (const linha of linhasAtivas(registroDeLinhas())) partes.push(await chaveDeStat(contactsFileDaLinha(linha.id)).catch(() => null));
    return partes.join('|');
  },
  ler: async () => {
    const registro = registroDeLinhas();
    const fundido = { phones: new Map<string, string>(), names: new Map<string, string>(), lids: new Set<string>(), hasSidecar: false };
    const ordem = [...linhasAtivas(registro).filter((l) => !l.padrao), ...linhasAtivas(registro).filter((l) => l.padrao)];
    for (const linha of ordem) {
      const sc = await readContactSidecar(linha.id);
      for (const [id, phone] of sc.phones) fundido.phones.set(id, phone);
      for (const [id, name] of sc.names) fundido.names.set(id, name);
      for (const id of sc.lids) fundido.lids.add(id);
      fundido.hasSidecar = fundido.hasSidecar || sc.hasSidecar;
    }
    return paraContacts(fundido);
  },
  ttlMs: TTL_MS,
});

/**
 * Conversas existentes como CHAVES completas (multi-linha): slug legado na
 * padrão, `<linha>--<slug>` nas demais — o mesmo slug puro em duas linhas
 * são dois itens. A chave do cache combina o stat de cada DATA_DIR de linha
 * (o mtime muda quando um chat nasce naquela pasta).
 */
export const slugsExistentes: () => Promise<ReadonlySet<string>> = cacheComChave({
  chave: async () => {
    const registro = registroDeLinhas();
    const partes: Array<string | null> = [];
    for (const linha of linhasAtivas(registro)) partes.push(await chaveDeStat(dirDaLinha(linha.id, registro)));
    return partes.join('|');
  },
  ler: async () => {
    const registro = registroDeLinhas();
    const out = new Set<string>();
    for (const linha of linhasAtivas(registro)) {
      try {
        const entries = await readdir(dirDaLinha(linha.id, registro), { withFileTypes: true });
        for (const e of entries) {
          if (!e.isDirectory() || e.name.startsWith('.')) continue;
          if (linha.padrao && e.name === 'linhas' && registro.linhas.some((l) => !l.padrao)) continue;
          out.add(chaveDe(linha.id, e.name, registro));
        }
      } catch {
        /* linha sem pasta ainda */
      }
    }
    return out;
  },
  ttlMs: TTL_MS,
});
