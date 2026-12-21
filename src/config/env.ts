import { z } from 'zod';

/** Porta opcional: vazia (`WAC_CONTROL_PORT=`) conta como não definida, não como 0. */
const PortaOpcional = z.preprocess(
  (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
  z.coerce.number().int().positive().optional(),
);

const EnvSchema = z.object({
  /** Pasta da sessão do WhatsApp (credenciais). */
  AUTH_DIR: z.string().min(1).default('auth'),
  /** Pasta raiz do conteúdo coletado. */
  DATA_DIR: z.string().min(1).default('data'),
  /** Retenção de mensagens em dias (0/ausente = desligada; boot aplica). */
  WAC_RETENCAO_DIAS: z.coerce.number().int().min(0).default(0),
  /** Arquivo de configuração de grupos. */
  GROUPS_CONFIG: z.string().min(1).default('groups.config.json'),
  LOG_LEVEL: z.string().default('info'),
  BAILEYS_LOG_LEVEL: z.string().default('warn'),
  /** Porta da API de controle local (envio de mensagens). Só em 127.0.0.1.
   * Nome canônico é WAC_CONTROL_PORT (o mesmo que o painel usa); CONTROL_PORT
   * continua aceita como fallback. Sem nenhuma, vale 4310. */
  WAC_CONTROL_PORT: PortaOpcional,
  CONTROL_PORT: PortaOpcional,
  /** Número com DDI (só dígitos, ex: 5511999999999) para pareamento headless por
   * código (servidor sem tela, tipo a nuvem). Vazio = fluxo por QR no terminal. */
  PAIR_NUMBER: z.string().trim().optional(),
  /** Identidade desta linha no registro multi-linha (`.linhas.json` do painel).
   * Vazio/ausente = `principal` (instalação de 1 linha, comportamento de hoje). */
  WAC_LINHA_ID: z.string().trim().optional(),
  /** Id da linha padrão do registro (F12): quando difere de `principal`, o filho
   * dela não prefixa a chave. O supervisor injeta; ausente = `principal` (legado). */
  WAC_LINHA_PADRAO_ID: z.string().trim().optional(),
  /** Arquivos globais do painel que o coletor lê (multi-linha): caminho absoluto
   * do `.triage.json` e do `.team.json` na raiz do painel. Ausentes = os do DATA_DIR. */
  WAC_TRIAGE_FILE: z.string().trim().optional(),
  WAC_TEAM_FILE: z.string().trim().optional(),
  /** Inscrições/chaves de Web Push na raiz do painel (uma inscrição vale para todas
   * as linhas). Ausentes = os do DATA_DIR. */
  WAC_PUSH_SUBS_FILE: z.string().trim().optional(),
  WAC_VAPID_FILE: z.string().trim().optional(),
  /** `.contatos-crm.json` do painel (opt-out de pós-venda); default o do DATA_DIR. */
  WAC_CRM_FILE: z.string().trim().optional(),
  /** `expediente.json` global do painel (F7: vale para todas as linhas); default o do DATA_DIR. */
  WAC_EXPEDIENTE_FILE: z.string().trim().optional(),
  /** `.webhooks.json` global do painel (webhooks por linha: o arquivo é do painel, não de cada DATA_DIR). */
  WAC_WEBHOOKS_FILE: z.string().trim().optional(),
  /** Pastas extras aceitas como origem de mídia pela API de controle (separadas por
   * `:` ou `;`), além do DATA_DIR da linha e do tmpdir de sempre. */
  CONTROL_ALLOWED_DIRS: z.string().trim().optional(),
});

type EnvBruto = z.infer<typeof EnvSchema>;

export type Env = Omit<
  EnvBruto,
  | 'WAC_CONTROL_PORT'
  | 'CONTROL_PORT'
  | 'WAC_LINHA_ID'
  | 'WAC_LINHA_PADRAO_ID'
  | 'CONTROL_ALLOWED_DIRS'
> & {
  /** Porta resolvida: WAC_CONTROL_PORT, senão CONTROL_PORT, senão 4310. */
  CONTROL_PORT: number;
  /** Linha deste processo no registro multi-linha (`principal` = legado de 1 linha). */
  WAC_LINHA_ID: string;
  /** Id da linha padrão do registro (default `principal`). */
  WAC_LINHA_PADRAO_ID: string;
  /** Pastas extras da API de controle (lista já separada; vazia = só DATA_DIR + tmpdir). */
  CONTROL_ALLOWED_DIRS: string[];
};

const bruto = EnvSchema.parse(process.env);
const {
  WAC_CONTROL_PORT,
  CONTROL_PORT,
  WAC_LINHA_ID,
  WAC_LINHA_PADRAO_ID,
  CONTROL_ALLOWED_DIRS,
  ...resto
} = bruto;

/** Config carregada e validada uma única vez no boot. */
export const env: Env = {
  ...resto,
  CONTROL_PORT: WAC_CONTROL_PORT ?? CONTROL_PORT ?? 4310,
  WAC_LINHA_ID: WAC_LINHA_ID?.trim() ? WAC_LINHA_ID.trim() : 'principal',
  WAC_LINHA_PADRAO_ID: WAC_LINHA_PADRAO_ID?.trim() ? WAC_LINHA_PADRAO_ID.trim() : 'principal',
  CONTROL_ALLOWED_DIRS: (CONTROL_ALLOWED_DIRS ?? '')
    .split(/[:;]/)
    .map((p) => p.trim())
    .filter(Boolean),
};

/**
 * Chave de conversa desta linha no arquivo global de triagem (painel):
 * linha principal é o slug puro (legado byte-idêntico); as demais prefixam
 * `<linha>--`. Espelha `chaveDe` de `web/lib/linhas.ts` (o coletor não importa
 * do painel; o formato é o contrato).
 */
export function chaveDaConversa(slug: string, linhaId: string = env.WAC_LINHA_ID): string {
  return linhaId === env.WAC_LINHA_PADRAO_ID ? slug : `${linhaId}--${slug}`;
}

/** Últimos 4 dígitos do próprio número (só para JID de telefone; LID não é número). */
export function ultimos4DoJid(jid: string | null | undefined): string {
  if (!jid || !jid.endsWith('@s.whatsapp.net')) return '';
  const digitos = jid.split('@')[0]?.replace(/\D/g, '') ?? '';
  return digitos.length >= 4 ? digitos.slice(-4) : '';
}
