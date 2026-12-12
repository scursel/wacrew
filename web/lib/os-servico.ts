import { obterContatoCrm } from "./contatos-crm";
import { destinoDaChave } from "./equipe/destino";
import { montarAvisoOS, osDaConversa, previsaoAtrasada, type EstadoOS } from "./os";
import { interpolarResposta } from "./respostas-prontas-interp";
import { readRespostasProntas } from "./respostas-prontas";
import { veiculoPrincipal, veiculosEfetivos } from "./veiculos";

/**
 * Contexto da OS na conversa para as rotas (dono e equipe): estado atual,
 * previsão vencida derivada, destino (jid) para o aviso de 1 clique e o texto
 * sugerido — do pack (atalho `status-os`, quando semeado) ou do padrão por etapa.
 */
export interface ContextoOS {
  estado: EstadoOS | null;
  atrasada: boolean;
  destinoJid: string | null;
  avisoSugerido: string | null;
}

export async function contextoOS(chave: string): Promise<ContextoOS> {
  const [estado, contato, pack] = await Promise.all([
    osDaConversa(chave),
    obterContatoCrm(chave).catch(() => null),
    readRespostasProntas().catch(() => []),
  ]);
  const principal = contato ? veiculoPrincipal(veiculosEfetivos(contato)) : null;
  const veiculoNome = principal ? [principal.marca, principal.modelo].filter(Boolean).join(" ") || null : null;
  const itemPack = pack.find((r) => r.atalho === "status-os") ?? null;

  let avisoSugerido: string | null = null;
  if (estado?.etapa) {
    if (itemPack) {
      const interpolado = interpolarResposta(itemPack.texto, {
        veiculo: veiculoNome ?? "",
        placa: principal?.placaNormalizada ?? "",
      });
      avisoSugerido = montarAvisoOS({
        etapa: estado.etapa,
        previsaoEm: estado.previsaoEm ?? null,
        templatePack: interpolado,
      });
    } else {
      avisoSugerido = montarAvisoOS({
        etapa: estado.etapa,
        veiculoNome,
        placa: principal?.placaNormalizada ?? null,
        previsaoEm: estado.previsaoEm ?? null,
      });
    }
  }
  const destinoJid = await destinoDaChave(chave).catch(() => null);
  return { estado, atrasada: previsaoAtrasada(estado), destinoJid, avisoSugerido };
}
