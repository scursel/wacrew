import type { MessageView } from './data';
import { horaBRT } from './context';

/**
 * Mensagem da ÚLTIMA mídia entre os `tipos` dados (varre de trás pra frente).
 * Resolve o atrito de chamar ler_mensagens só pra extrair um path opaco antes de
 * transcrever/ver_imagem/etc. — o caso dominante é "a mídia que ACABOU de
 * chegar". null se não há mídia desses tipos. Função pura/testável.
 */
export function ultimaMidia(msgs: MessageView[], tipos: readonly string[]): MessageView | null {
  for (let i = msgs.length - 1; i >= 0; i--) {
    const m = msgs[i];
    if (m.mediaPath && tipos.includes(m.type)) return m;
  }
  return null;
}

/** mediaPath da última mídia entre `tipos` (ver `ultimaMidia`). */
export function ultimaMidiaPath(msgs: MessageView[], tipos: readonly string[]): string | null {
  return ultimaMidia(msgs, tipos)?.mediaPath ?? null;
}

/**
 * Texto que identifica a mídia devolvida ao agente: o path (`midia`) e, quando a
 * mensagem é conhecida, o `id` e a `hora_brt`. Sem a mensagem, só o path.
 */
export function identificacaoMidia(path: string, msg?: MessageView | null): string {
  const partes = [`midia: ${path}`];
  if (msg?.id) partes.push(`id: ${msg.id}`);
  if (msg?.timestamp) partes.push(`hora_brt: ${horaBRT(msg.timestamp)}`);
  return partes.join(' | ');
}

/**
 * Mídia que a tool vai mostrar. Com `mediaPath` explícito, a mensagem é procurada
 * só pra enriquecer a identificação (fica `null` se não achar). Sem ele, é a
 * ÚLTIMA mídia entre `tipos`, ou `null` se não há nenhuma. Função pura/testável.
 */
export function escolherMidia(
  msgs: MessageView[],
  mediaPath: string | undefined,
  tipos: readonly string[],
): { path: string; msg: MessageView | null } | null {
  if (mediaPath) return { path: mediaPath, msg: msgs.find((m) => m.mediaPath === mediaPath) ?? null };
  const ultima = ultimaMidia(msgs, tipos);
  return ultima?.mediaPath ? { path: ultima.mediaPath, msg: ultima } : null;
}

/**
 * Blocos de conteúdo da tool de mídia: as imagens e, logo depois, o texto que diz
 * qual mídia foi devolvida. A nota de slug (se houver) vai por último.
 */
export function conteudoDeMidia<I>(
  imagens: I[],
  midia: { path: string; msg: MessageView | null },
  nota?: string,
): Array<I | { type: 'text'; text: string }> {
  return [
    ...imagens,
    { type: 'text' as const, text: identificacaoMidia(midia.path, midia.msg) },
    ...(nota ? [{ type: 'text' as const, text: nota }] : []),
  ];
}
