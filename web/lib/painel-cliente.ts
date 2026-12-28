import { cache } from 'react';
import { desdeQuando, midiaDaConversa, type PainelCliente, pessoasDaConversa } from './caixa';
import { buildContacts, displayNameOf, pessoaDe, roleOf, type Contacts } from './contacts';
import { lerContatosCrm } from './contatos-crm';
import type { MessageRecord } from './data';
import { autonomoDosIrmaos } from './dm-irmaos';
import { slugDeChave } from './linhas';
import type { TriageState } from './triage';
import { veiculosEfetivos } from './veiculos';

/** O mapa de contatos relê todos os chats: uma vez por renderização. */
const contatosDaRequisicao = cache(() => buildContacts());

interface Base {
  slug: string;
  nome: string;
  avatarPath: string | null;
  /** Todos os registros da conversa (não só a janela da tela). */
  registros: MessageRecord[];
  /** Irmãos da DM partida (telefone × LID), canônico incluído. Sem isso, vale só o `slug`. */
  irmaos?: string[];
}

/**
 * Painel do cliente da conversa. Sem `triage`, é a versão da equipe: quem fala,
 * a mídia e os veículos, nada de etiqueta ou modo da IA.
 */
export async function dadosDoPainel(
  b: Base,
  triage: TriageState | null,
  opts: { contatos?: Contacts } = {},
): Promise<PainelCliente> {
  // Quem abre a conversa passa os contatos direcionados dela (etapa 2); o resto segue no índice global.
  const contatos = opts.contatos ?? (await contatosDaRequisicao());
  const crm = await lerContatosCrm().catch(() => null);
  // Preferência pela chave completa e irmãos da mesma linha; slug nu só como
  // fallback legado quando a chave já é a linha padrão (sem prefixo).
  const candidatosCrm = [
    b.slug,
    ...(b.irmaos ?? []),
    ...(b.slug.includes("--") ? [] : [slugDeChave(b.slug)]),
  ];
  const contatoVeiculos = crm
    ? [...new Set(candidatosCrm)].map((id) => crm[id]).find(Boolean) ?? null
    : null;
  const veiculos = veiculosEfetivos(contatoVeiculos);
  const dm = slugDeChave(b.slug).startsWith('dm-');
  const pessoas = pessoasDaConversa(b.registros, {
    papel: (id) => roleOf(contatos, id),
    nome: (senderName, id) => dm ? b.nome : displayNameOf(contatos, senderName, id),
    // LID e telefone da mesma pessoa viram uma linha só.
    chave: (id) => pessoaDe(contatos, id),
  });
  const base = {
    slug: b.slug,
    nome: b.nome,
    tipo: dm ? ('dm' as const) : ('grupo' as const),
    avatarPath: b.avatarPath,
    pessoas,
    midia: midiaDaConversa(b.registros),
    veiculos,
  };
  const desde = desdeQuando(b.registros[0]?.timestamp ?? null);
  if (!triage) return { ...base, desde, dono: null };

  return {
    ...base,
    desde,
    dono: {
      etiquetas: triage.etiquetas[b.slug] ?? [],
      conhecidas: [...new Set([...(triage.etiquetasPadrao ?? []), ...Object.values(triage.etiquetas).flat()])],
      autonomo: autonomoDosIrmaos(triage.autonomo, b.irmaos ?? [b.slug]),
      copiloto: Boolean(triage.copilot[b.slug] || (b.irmaos ?? []).some((s) => triage.copilot[s])),
      silenciado: Boolean(triage.muted[b.slug]),
    },
  };
}
