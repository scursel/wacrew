/**
 * OS-lite (Feature 5, spec L6): etapa do carro na conversa (recebido →
 * avaliando → aguardando aprovação → aguardando peça → em serviço → pronto),
 * com previsão derivada (vencida aparece sem gravar nada) e aviso ao cliente
 * em 1 clique montado de template. Arquivo único `.os.json` do painel,
 * chaveado pela chave de conversa (composta na multi-linha, via L5).
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { writeJsonAtomic } from "./json-store";
import { ETAPAS_OFICINA, ROTULO_ETAPA_OFICINA, type EtapaOficina } from "./kanban";
import { normalizarChave } from "./linhas";
import { DATA_DIR, registroDeLinhas } from "./paths";

export type EtapaOS = EtapaOficina;

export const ETAPAS_OS: EtapaOS[] = [...ETAPAS_OFICINA];

export const ROTULO_ETAPA_OS: Record<EtapaOS, string> = ROTULO_ETAPA_OFICINA;

export interface EventoHistoricoOS {
  etapa: EtapaOS | null;
  em: string;
  por: string;
  previsaoEm?: string;
  nota?: string;
}

export interface EstadoOS {
  etapa?: EtapaOS;
  veiculoId?: string;
  previsaoEm?: string;
  atualizadoEm: string;
  historico: EventoHistoricoOS[];
}

/** Previsão vencida é derivada na leitura: nunca gravada. */
export function previsaoAtrasada(estado: EstadoOS | null | undefined, agoraMs: number = Date.now()): boolean {
  if (!estado?.previsaoEm || !estado.etapa || estado.etapa === "pronto") return false;
  const t = Date.parse(estado.previsaoEm);
  return Number.isFinite(t) && t < agoraMs;
}

const arquivo = (dataDir = DATA_DIR) => join(dataDir, ".os.json");

export async function lerOS(dataDir = DATA_DIR): Promise<Record<string, EstadoOS>> {
  try {
    const j = JSON.parse(await readFile(arquivo(dataDir), "utf8")) as unknown;
    return j && typeof j === "object" && !Array.isArray(j) ? (j as Record<string, EstadoOS>) : {};
  } catch {
    return {};
  }
}

let fila: Promise<unknown> = Promise.resolve();

export function alterarOS(
  mudar: (s: Record<string, EstadoOS>) => void,
  dataDir = DATA_DIR,
): Promise<Record<string, EstadoOS>> {
  const passo = fila.then(async () => {
    const s = await lerOS(dataDir);
    mudar(s);
    await writeJsonAtomic(arquivo(dataDir), s);
    return s;
  });
  fila = passo.catch(() => undefined);
  return passo;
}

function chaveNormalizada(chave: string): string {
  try {
    return normalizarChave(chave, registroDeLinhas());
  } catch {
    return normalizarChave(chave);
  }
}

/**
 * Grava a etapa (transições livres: oficina volta etapa o tempo todo, sem
 * trava de ordem). Histórico completo sempre; previsão só muda quando vem.
 */
export async function definirEtapaOS(
  chave: string,
  etapa: EtapaOS,
  opts: { por: string; previsaoEm?: string | null; nota?: string; veiculoId?: string; agora?: Date },
  dataDir = DATA_DIR,
): Promise<EstadoOS> {
  const chaveAlvo = chaveNormalizada(chave);
  const agoraIso = (opts.agora ?? new Date()).toISOString();
  let resultado: EstadoOS | null = null;
  await alterarOS((s) => {
    const atual = s[chaveAlvo] ?? { atualizadoEm: agoraIso, historico: [] };
    const proximo: EstadoOS = {
      ...atual,
      etapa,
      atualizadoEm: agoraIso,
      ...(opts.veiculoId ? { veiculoId: opts.veiculoId } : {}),
      ...(opts.previsaoEm !== undefined
        ? opts.previsaoEm
          ? { previsaoEm: opts.previsaoEm }
          : { previsaoEm: undefined }
        : {}),
      historico: [
        ...atual.historico,
        {
          etapa,
          em: agoraIso,
          por: opts.por,
          ...(opts.previsaoEm ? { previsaoEm: opts.previsaoEm } : {}),
          ...(opts.nota?.trim() ? { nota: opts.nota.trim() } : {}),
        },
      ],
    };
    if (proximo.previsaoEm === undefined) delete proximo.previsaoEm;
    s[chaveAlvo] = proximo;
    resultado = proximo;
  }, dataDir);
  return resultado as unknown as EstadoOS;
}

/**
 * Remove a etapa atual da OS (e a previsão associada), preservando o histórico
 * com o registro da remoção. Sem OS gravada, não escreve nada.
 */
export async function limparEtapaOS(
  chave: string,
  opts: { por: string; nota?: string; agora?: Date },
  dataDir = DATA_DIR,
): Promise<EstadoOS | null> {
  const chaveAlvo = chaveNormalizada(chave);
  const agoraIso = (opts.agora ?? new Date()).toISOString();
  let resultado: EstadoOS | null = null;
  await alterarOS((s) => {
    const atual = s[chaveAlvo];
    if (!atual) return;
    const tinhaMarcacao = Boolean(atual.etapa || atual.previsaoEm);
    const proximo: EstadoOS = {
      ...atual,
      atualizadoEm: agoraIso,
      historico: tinhaMarcacao
        ? [
            ...atual.historico,
            {
              etapa: null,
              em: agoraIso,
              por: opts.por,
              ...(opts.nota?.trim() ? { nota: opts.nota.trim() } : {}),
            },
          ]
        : atual.historico,
    };
    delete proximo.etapa;
    delete proximo.previsaoEm;
    s[chaveAlvo] = proximo;
    resultado = proximo;
  }, dataDir);
  return resultado;
}

export async function osDaConversa(
  chave: string,
  dataDir = DATA_DIR,
): Promise<EstadoOS | null> {
  const s = await lerOS(dataDir);
  return s[chaveNormalizada(chave)] ?? null;
}

const TEMPLATES_AVISO: Record<EtapaOS, string> = {
  recebido: "Recebemos seu carro{veiculo} aqui na oficina. Já está com a gente!",
  avaliando: "Estamos avaliando seu carro{veiculo} e já te avisamos o que precisa.",
  "aguardando-aprovacao": "Terminamos de avaliar seu carro{veiculo} — o orçamento está te esperando na conversa. Qualquer dúvida me chama por aqui.",
  "aguardando-peca": "Seu carro{veiculo} está aguardando a peça chegar para seguirmos com o serviço.",
  "em-servico": "Seu carro{veiculo} já está em serviço{previsao}.",
  pronto: "Seu carro{veiculo} está pronto{previsao}! Pode passar para retirar.",
};

/**
 * Texto curto do aviso de 1 clique. Sem template do pack (atalho `status-os`
 * semeado pelo dono), usa o padrão por etapa. Variáveis simples:
 * {veiculo} vira " do <modelo>" só quando há veículo; {placa}/{previsao}/{etapa}
 * idem — slot ausente some sem deixar frase quebrada.
 */
export function montarAvisoOS(opts: {
  etapa: EtapaOS;
  veiculoNome?: string | null;
  placa?: string | null;
  previsaoEm?: string | null;
  templatePack?: string | null;
}): string {
  const base = opts.templatePack?.trim() ? opts.templatePack : TEMPLATES_AVISO[opts.etapa];
  const veiculo = opts.veiculoNome?.trim() ? ` do ${opts.veiculoNome.trim()}` : "";
  const previsao = opts.previsaoEm
    ? ` — previsão: ${new Date(opts.previsaoEm).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}`
    : "";
  return base
    .replaceAll("{veiculo}", veiculo)
    .replaceAll("{placa}", opts.placa?.trim() ?? "")
    .replaceAll("{previsao}", previsao)
    .replaceAll("{etapa}", ROTULO_ETAPA_OS[opts.etapa].toLowerCase())
    .replace(/\s{2,}/g, " ")
    .trim();
}
