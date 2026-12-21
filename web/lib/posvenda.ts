import type { Contacts } from "./contacts";
import type { ContatoCrm } from "./contatos-crm";
import { slugsIrmaosDeDm } from "./dm-irmaos";
import { formatarPlaca } from "./placa";
import { veiculosEfetivos, type Veiculo } from "./veiculos";

/**
 * Pós-venda aprovável (Feature A): quem está "vencendo esta semana" a partir
 * da ficha do veículo. Regra pura (sem I/O): data do próximo serviço na
 * janela de 7 dias, km atual atingindo o próximo serviço, ou último
 * óleo/revisão há pelo menos ~11 meses sem próximo marcado. Opt-out na ficha
 * (`posVendaOptOutEm`) tira da lista para sempre.
 */

export interface ItemPosVenda {
  /** Chave de conversa (id do contato na ficha). */
  contatoId: string;
  nome: string;
  veiculoId: string;
  veiculoRotulo: string;
  placa: string | null;
  servico: string;
  motivo: "data" | "km" | "tempo";
  vencimentoEm: string | null;
  detalhe: string;
}

const DIA_MS = 86_400_000;
/** Sem próximo serviço marcado: último óleo/revisão velho assim pede lembrete. */
const TEMPO_LIMITE_MS = 335 * DIA_MS;

function dataNoFuso(ms: number, timezone: string): string {
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(new Date(ms));
    const g = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
    return `${g("year")}-${g("month")}-${g("day")}`;
  } catch {
    return new Date(ms).toISOString().slice(0, 10);
  }
}

function rotuloVeiculo(v: Veiculo): string {
  return [v.marca, v.modelo].filter(Boolean).join(" ") || v.modelo || "seu carro";
}

export function vencendoEstaSemana(
  contatos: Record<string, ContatoCrm>,
  agoraMs: number = Date.now(),
  timezone = "America/Sao_Paulo",
  contacts?: Pick<Contacts, "phones" | "lids">,
): ItemPosVenda[] {
  const hoje = dataNoFuso(agoraMs, timezone);
  const limite = dataNoFuso(agoraMs + 7 * DIA_MS, timezone);
  const out: ItemPosVenda[] = [];
  const existentes = contacts ? new Set(Object.keys(contatos)) : null;

  for (const contato of Object.values(contatos)) {
    if (contato.posVendaOptOutEm) continue;
    // Opt-out no irmão LID/telefone da MESMA linha também vale para esta ficha.
    if (
      contacts &&
      existentes &&
      slugsIrmaosDeDm(contato.id, contacts, existentes).some(
        (s) => s !== contato.id && Boolean(contatos[s]?.posVendaOptOutEm),
      )
    ) {
      continue;
    }
    for (const v of veiculosEfetivos(contato)) {
      const base = {
        contatoId: contato.id,
        nome: contato.nome || contato.id,
        veiculoId: v.id,
        veiculoRotulo: rotuloVeiculo(v),
        placa: v.placaNormalizada ? formatarPlaca(v.placaNormalizada) : null,
      };
      const proximo = v.proximo;
      if (proximo?.servico && proximo.data && proximo.data >= hoje && proximo.data <= limite) {
        out.push({
          ...base,
          servico: proximo.servico,
          motivo: "data",
          vencimentoEm: proximo.data,
          detalhe: `próximo serviço em ${proximo.data}`,
        });
        continue;
      }
      if (proximo?.servico && proximo.km !== undefined && v.kmAtual !== undefined && v.kmAtual >= proximo.km) {
        out.push({
          ...base,
          servico: proximo.servico,
          motivo: "km",
          vencimentoEm: proximo.data ?? null,
          detalhe: `km atual ${v.kmAtual.toLocaleString("pt-BR")} atingiu os ${proximo.km.toLocaleString("pt-BR")} km`,
        });
        continue;
      }
      if (!proximo?.servico) {
        const candidatos: Array<{ servico: string; data: string }> = [];
        if (v.ultimoOleo?.data) candidatos.push({ servico: "óleo", data: v.ultimoOleo.data });
        if (v.ultimaRevisao?.data) candidatos.push({ servico: "revisão", data: v.ultimaRevisao.data });
        candidatos.sort((a, b) => (a.data < b.data ? 1 : -1));
        const ultimo = candidatos[0];
        if (ultimo && agoraMs - Date.parse(ultimo.data) >= TEMPO_LIMITE_MS) {
          out.push({
            ...base,
            servico: ultimo.servico,
            motivo: "tempo",
            vencimentoEm: ultimo.data,
            detalhe: `último ${ultimo.servico} em ${ultimo.data}`,
          });
        }
      }
    }
  }
  return out.sort((a, b) => {
    const ka = a.vencimentoEm ?? "9999";
    const kb = b.vencimentoEm ?? "9999";
    return ka < kb ? -1 : ka > kb ? 1 : a.nome.localeCompare(b.nome, "pt-BR");
  });
}

/** Texto curto personalizado do lembrete (editável na revisão antes de aprovar). */
export function textoPosVenda(item: ItemPosVenda): string {
  const primeiro = item.nome.trim().split(/\s+/)[0] ?? "";
  const saudacao = primeiro ? `Oi, ${primeiro}! ` : "Oi! ";
  if (item.motivo === "km") {
    return `${saudacao}Passando para lembrar: seu ${item.veiculoRotulo} já está na hora da ${item.servico} (${item.detalhe}). Quer que eu agende um horário?`;
  }
  if (item.motivo === "tempo") {
    return `${saudacao}Faz um tempo que fizemos ${item.servico} do seu ${item.veiculoRotulo} (${item.detalhe}). Que tal agendar o próximo?`;
  }
  return `${saudacao}Sua ${item.servico} do ${item.veiculoRotulo} está chegando (${item.detalhe}). Quer que eu reserve um horário?`;
}

/** "SAIR"/"parar"/"stop" como mensagem inteira (opt-out do cliente no chat). */
export function ehOptOut(texto: string): boolean {
  return /^\s*(sair|parar|stop)\b[\s!.]*$/i.test(texto.trim());
}

/**
 * Próxima abertura do expediente (para adiar a execução do job aprovado fora
 * do horário). `cfg` no formato do expediente web; sem faixa nos próximos 7
 * dias, devolve agora (o agendador executa assim mesmo).
 */
export function proximaAberturaIso(
  instante: Date,
  cfg: { timezone: string; dias: Partial<Record<string, [string, string]>>; ativo?: boolean },
): string {
  if (!cfg.ativo) return instante.toISOString();
  const fmtDia = (ms: number) => {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: cfg.timezone,
      weekday: "short",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).formatToParts(new Date(ms));
    const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
    const wdMap: Record<string, string> = { Sun: "dom", Mon: "seg", Tue: "ter", Wed: "qua", Thu: "qui", Fri: "sex", Sat: "sab" };
    return { dia: wdMap[get("weekday")] ?? "dom", min: Number(get("hour")) * 60 + Number(get("minute")) };
  };
  for (let d = 0; d < 8; d++) {
    const ref = new Date(instante.getTime() + d * DIA_MS);
    const { dia, min } = fmtDia(ref.getTime());
    const faixa = cfg.dias[dia];
    if (!faixa) continue;
    const [hh, mm] = faixa[0].split(":").map(Number);
    const abreMin = (hh ?? 0) * 60 + (mm ?? 0);
    if (d === 0 && min >= abreMin) continue;
    const delta = d * DIA_MS + (abreMin - min) * 60_000;
    return new Date(instante.getTime() + delta).toISOString();
  }
  return instante.toISOString();
}

/** Está dentro do horário comercial agora? (mesma leitura do expediente-comum) */
export function dentroDoHorario(
  instante: Date,
  cfg: { timezone: string; dias: Partial<Record<string, [string, string]>>; ativo?: boolean },
): boolean {
  if (!cfg.ativo) return true;
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: cfg.timezone,
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(instante);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  const wdMap: Record<string, string> = { Sun: "dom", Mon: "seg", Tue: "ter", Wed: "qua", Thu: "qui", Fri: "sex", Sat: "sab" };
  const faixa = cfg.dias[wdMap[get("weekday")] ?? "dom"];
  if (!faixa) return false;
  const [ah, am] = faixa[0].split(":").map(Number);
  const [fh, fm] = faixa[1].split(":").map(Number);
  const min = Number(get("hour")) * 60 + Number(get("minute"));
  return min >= (ah ?? 0) * 60 + (am ?? 0) && min < (fh ?? 0) * 60 + (fm ?? 0);
}
