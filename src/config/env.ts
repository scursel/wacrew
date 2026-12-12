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
});

type EnvBruto = z.infer<typeof EnvSchema>;

export type Env = Omit<EnvBruto, 'WAC_CONTROL_PORT' | 'CONTROL_PORT'> & {
  /** Porta resolvida: WAC_CONTROL_PORT, senão CONTROL_PORT, senão 4310. */
  CONTROL_PORT: number;
};

const bruto = EnvSchema.parse(process.env);
const { WAC_CONTROL_PORT, CONTROL_PORT, ...resto } = bruto;

/** Config carregada e validada uma única vez no boot. */
export const env: Env = {
  ...resto,
  CONTROL_PORT: WAC_CONTROL_PORT ?? CONTROL_PORT ?? 4310,
};
