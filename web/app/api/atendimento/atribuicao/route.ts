import { NextResponse } from 'next/server';
import { slugValido } from '@/lib/api-v1';
import { atendenteDoPedido, ErroHttp, exigirChat, irmaosAutorizados, respostaDeErro } from '@/lib/equipe/acesso';
import { atribuirRoundRobinSeLivre, DONO, lerAtribuicoes, lerHistoricoAtribuicoes, registrarComResultado, type EventoAtribuicao } from '@/lib/equipe/atribuicoes';
import { agendarCsatPosResolver } from '@/lib/equipe/csat-gatilho';
import { lerDepartamentos, lerNomeDono } from '@/lib/equipe/departamentos';
import { contatosDeIdentidade, slugsExistentes } from '@/lib/equipe/identidade';
import { notificarAgente } from '@/lib/equipe/notificacoes-internas';
import { chaveCanonicoDaConversa } from '@/lib/equipe/chave-conversa';
import { quemAtendeDoPedido } from '@/lib/equipe/quem';
import {
  erroDelegacaoSemResumo,
  motivoEfetivoDelegacao,
  resumoEfetivoDelegacao,
  resumoRoundRobin,
  textoNotaDelegacao,
  textoNotificacaoDelegacao,
} from '@/lib/equipe/resumo-passagem';
import { acharUsuario, lerUsuarios } from '@/lib/equipe/usuarios';
import { adicionarNotaInterna } from '@/lib/notas-internas';
import { setAutonomo, setResolved } from '@/lib/triage';
import { dispararWebhook } from '@/lib/webhooks';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  try {
    const quem = await quemAtendeDoPedido();
    const slug = new URL(req.url).searchParams.get('slug')?.trim() ?? '';
    if (!slugValido(slug)) throw new ErroHttp(400, 'slug inválido');
    const existentes = await slugsExistentes();
    if (!existentes.has(slug)) throw new ErroHttp(404, 'não encontrado');
    if (quem.papel === 'atendente') exigirChat(await atendenteDoPedido(), slug);
    const canonico = await chaveCanonicoDaConversa(slug);
    const [raw, usuarios, deptos, nomeDono] = await Promise.all([
      lerHistoricoAtribuicoes(canonico),
      lerUsuarios(),
      lerDepartamentos(),
      lerNomeDono(),
    ]);
    const nomeDe = new Map(usuarios.map((u) => [u.login, u.nome]));
    nomeDe.set(DONO, nomeDono);
    const depNome = new Map(deptos.map((d) => [d.id, d.nome]));
    const eventos = raw.map((ev) => ({
      ...ev,
      porNome: ev.por ? (nomeDe.get(ev.por) ?? ev.por) : null,
      paraNome: ev.para ? (nomeDe.get(ev.para) ?? ev.para) : null,
      departamentoNome: ev.departamento ? (depNome.get(ev.departamento) ?? ev.departamento) : null,
    }));
    return NextResponse.json({ eventos });
  } catch (e) {
    return respostaDeErro(e);
  }
}

export async function POST(req: Request) {
  try {
    const quem = await quemAtendeDoPedido();
    const body = await req.json().catch(() => null) as Record<string, unknown> | null;
    if (!body || typeof body.slug !== 'string' || !slugValido(body.slug)) throw new ErroHttp(400, 'slug inválido');
    const slug = body.slug;
    const existentes = await slugsExistentes();
    if (!existentes.has(slug)) throw new ErroHttp(404, 'não encontrado');
    const atendente = quem.papel === 'atendente' ? await atendenteDoPedido() : null;
    if (atendente) exigirChat(atendente, slug);
    // Irmãos DM da mesma linha, só os que quem chamou pode ver (atendente: filtrado; dono: todos).
    const irmaosDaConversa = async (): Promise<string[]> =>
      irmaosAutorizados(atendente, slug, await contatosDeIdentidade(), existentes);
    // Toda resposta ao atendente expõe só chaves permitidas: o canônico global continua
    // valendo por dentro (atribuição/CSAT), mas fora vai a chave autorizada dele.
    const respostaParaQuemChamou = (canonicoInterno: string, chaves: string[]): { canonico: string; chaves: string[] } => {
      if (!atendente) return { canonico: canonicoInterno, chaves };
      const permitidas = chaves.filter((ch) => atendente.chats.has(ch));
      return {
        canonico: atendente.chats.has(canonicoInterno) ? canonicoInterno : slug,
        chaves: permitidas.includes(slug) ? permitidas : [slug, ...permitidas],
      };
    };
    const { acao, para, departamento, nota, resumo, motivo, confirmadoSemResumo } = body;
    const deptos = await lerDepartamentos();
    const depObj = typeof departamento === 'string' ? deptos.find((d) => d.id === departamento) : undefined;
    if (departamento !== undefined && departamento !== null && (typeof departamento !== 'string' || !depObj)) {
      throw new ErroHttp(400, 'departamento inválido');
    }
    const notaLimpa = typeof nota === 'string' && nota.trim() ? nota.trim() : undefined;
    // Resumo da passagem (F8): `resumo` estruturado; a `nota` legada vale como ponte.
    const resumoLimpo = resumoEfetivoDelegacao({
      resumo: typeof resumo === 'string' ? resumo : undefined,
      nota: notaLimpa,
    });
    const motivoLimpo = motivoEfetivoDelegacao({
      motivo: typeof motivo === 'string' ? motivo : undefined,
    });
    let evento: EventoAtribuicao;
    switch (acao) {
      case 'reabrir': {
        const chavesReabrir = await irmaosDaConversa();
        for (const irmao of chavesReabrir) await setResolved(irmao, '');
        // O histórico da conversa mostra quem reabriu — e o `resolvidoEm` sai junto,
        // para a IA não tratar a reabertura manual como atendimento novo.
        const canonicoReabrir = await chaveCanonicoDaConversa(slug);
        const resultadoReabrir = await registrarComResultado(canonicoReabrir, { tipo: 'reabrir', por: quem.id });
        const expostoReabrir = respostaParaQuemChamou(canonicoReabrir, chavesReabrir);
        return NextResponse.json({
          ok: true,
          aplicou: resultadoReabrir.aplicou,
          atribuicao: resultadoReabrir.atribuicao,
          slug,
          canonico: expostoReabrir.canonico,
          chaves: expostoReabrir.chaves,
          resolvidoEm: null,
          confirmadoEmMs: Date.now(),
        });
      }
      case 'assumir':
      case 'soltar':
      case 'resolver':
        evento = { tipo: acao, por: quem.id };
        break;
      case 'delegar': {
        if (typeof para !== 'string' || (para !== DONO && !(await acharUsuario(para))?.ativo)) throw new ErroHttp(400, 'responsável inválido');
        // Sem resumo só com confirmação explícita: quem recebe não pode ter de reler tudo.
        const erroResumo = erroDelegacaoSemResumo({
          resumo: resumoLimpo,
          motivo: motivoLimpo,
          confirmadoSemResumo: confirmadoSemResumo === true,
        });
        if (erroResumo) throw new ErroHttp(400, erroResumo);
        evento = {
          tipo: 'delegar',
          por: quem.id,
          para,
          ...(departamento !== undefined ? { departamento: departamento as string | null } : {}),
          ...(resumoLimpo ? { resumo: resumoLimpo } : {}),
          ...(motivoLimpo ? { motivo: motivoLimpo } : {}),
        };
        break;
      }
      case 'departamento':
        if (departamento === undefined) throw new ErroHttp(400, 'departamento inválido');
        evento = { tipo: 'departamento', por: quem.id, departamento: departamento as string | null };
        break;
      default:
        throw new ErroHttp(400, 'ação inválida');
    }
    const canonico = await chaveCanonicoDaConversa(slug);
    let chavesDaAcao: string[] = [canonico];
    let resolvidoEmDaAcao: string | null = null;
    if (acao === 'resolver') {
      const agora = new Date().toISOString();
      // Contrato O2: o corte é gravado nestas chaves e o mesmo instante volta na resposta.
      chavesDaAcao = await irmaosDaConversa();
      resolvidoEmDaAcao = agora;
      for (const irmao of chavesDaAcao) await setResolved(irmao, agora);
    }
    // CSAT (F7): responsável/departamento de antes do resolver carimbam a nota.
    const atribuicaoAnterior =
      acao === 'resolver' ? (await lerAtribuicoes().catch(() => null))?.[canonico] : undefined;
    // Primeiro a atribuição (operação serializada): só os efeitos abaixo de um "assumir"
    // que de fato aplicou. Ocupado por outra pessoa, quem clicou recebe 409 — sem desligar
    // o autônomo da IA, sem webhook de atribuição para o responsável antigo.
    const resultado = await registrarComResultado(canonico, evento);
    let atribuicao = resultado.atribuicao;
    if (acao === 'assumir' && resultado.conflito) {
      // O aviso ao cliente usa o nome de exibição do responsável, não o login.
      const responsavel = atribuicao.responsavel ?? '';
      const nomeResponsavel =
        responsavel === DONO
          ? await lerNomeDono().catch(() => responsavel)
          : ((await acharUsuario(responsavel).catch(() => null))?.nome ?? responsavel);
      const expostoConflito = respostaParaQuemChamou(canonico, [canonico]);
      return NextResponse.json(
        {
          ok: false,
          aplicou: false,
          error: `Esta conversa já está com ${nomeResponsavel}.`,
          atribuicao,
          slug,
          canonico: expostoConflito.canonico,
          chaves: expostoConflito.chaves,
        },
        { status: 409 },
      );
    }
    if (resultado.aplicou && (acao === 'assumir' || acao === 'delegar')) {
      // Quem assume ou delega o atendimento assume no lugar da IA: desliga o modo autônomo no chat (e irmãos de DM).
      for (const irmao of await irmaosDaConversa()) await setAutonomo(irmao, false);
    }
    if (acao === 'delegar' && resultado.aplicou && typeof para === 'string') {
      const textoNota = textoNotaDelegacao({ resumo: resumoLimpo, motivo: motivoLimpo });
      if (textoNota) {
        await adicionarNotaInterna(slug, { autor: quem.id, autorNome: quem.nome, texto: textoNota }).catch(() => {});
      }
      if (para !== quem.id) {
        await notificarAgente({
          para,
          tipo: 'delegacao',
          slug,
          de: quem.id,
          deNome: quem.nome,
          texto: textoNotificacaoDelegacao({ resumo: resumoLimpo, motivo: motivoLimpo }),
        }).catch(() => {});
      }
    }
    if (acao === 'departamento' && depObj?.roundRobin && !atribuicao.responsavel) {
      // Checagem + delegação na mesma operação serializada (atribuirRoundRobinSeLivre):
      // quem assumiu entre a troca de departamento e esta chamada não perde a conversa.
      // O resumo da passagem do round-robin (F8) vai no próprio evento serializado.
      const rr = await atribuirRoundRobinSeLivre(canonico, quem.id, depObj.id, depObj.membros, resumoRoundRobin(depObj.nome));
      if (rr.aplicou && rr.escolhido) {
        atribuicao = rr.atribuicao;
        await notificarAgente({
          para: rr.escolhido,
          tipo: 'delegacao',
          slug,
          de: quem.id,
          deNome: quem.nome,
          texto: `Conversa atribuída via round-robin (${depObj.nome})`,
        }).catch(() => {});
      }
    }
    if (acao === 'resolver' && resultado.aplicou) {
      void dispararWebhook('conversation.resolved', {
        slug,
        canonico,
        por: quem.id,
        porNome: quem.nome,
      }).catch(() => {});
      // CSAT na resolução (F7): opt-in + condições decidem em csat-gatilho;
      // no modo confirmar o job nasce aguardando aprovação e nada sai sozinho.
      await agendarCsatPosResolver({
        slug,
        canonico,
        chave: canonico,
        agente: atribuicaoAnterior?.responsavel ?? quem.id,
        departamentoId: atribuicaoAnterior?.departamento ?? null,
        existentes,
      }).catch(() => false);
    } else if (resultado.aplicou && (acao === 'assumir' || acao === 'delegar')) {
      void dispararWebhook('conversation.assigned', {
        slug,
        canonico,
        acao,
        por: quem.id,
        porNome: quem.nome,
        responsavel: atribuicao.responsavel,
        departamento: atribuicao.departamento,
      }).catch(() => {});
    }
    const exposto = respostaParaQuemChamou(canonico, chavesDaAcao);
    return NextResponse.json({
      ok: true,
      aplicou: resultado.aplicou,
      atribuicao,
      slug,
      canonico: exposto.canonico,
      chaves: exposto.chaves,
      resolvidoEm: acao === 'resolver' ? resolvidoEmDaAcao : (atribuicao.resolvidoEm ?? null),
      // Versão pós-escrita: toda leitura iniciada antes da gravação terminar não aposenta o overlay.
      confirmadoEmMs: Date.now(),
    });
  } catch (e) {
    return respostaDeErro(e);
  }
}
