import { describe, expect, it } from 'vitest';
import {
  erroDelegacaoSemResumo,
  montarResumoPassagem,
  MSG_DELEGAR_SEM_RESUMO,
  passagemVisivelPara,
  resumoEfetivoDelegacao,
  resumoRoundRobin,
  textoNotaDelegacao,
  textoNotificacaoDelegacao,
  ultimaPassagemComTexto,
  ultimaPerguntaSemResposta,
} from './resumo-passagem';

describe('passagemVisivelPara', () => {
  it('só quem recebeu vê o card; sem eu/sem para, mantém o comportamento atual', () => {
    expect(passagemVisivelPara({ para: 'bia' }, 'bia')).toBe(true);
    expect(passagemVisivelPara({ para: 'bia' }, 'ana')).toBe(false);
    expect(passagemVisivelPara({ para: '@dono' }, '@dono')).toBe(true);
    expect(passagemVisivelPara({ para: null }, 'ana')).toBe(true);
    expect(passagemVisivelPara({ para: 'bia' }, undefined)).toBe(true);
  });
});

describe('ultimaPassagemComTexto', () => {
  it('usa a última delegação; sem texto some (não reaproveita passagem antiga)', () => {
    const comTexto = {
      ts: '2026-12-01T10:00:00.000Z',
      tipo: 'delegar',
      para: 'bia',
      resumo: 'Precisa de pneu',
    };
    const semTexto = { ts: '2026-12-02T10:00:00.000Z', tipo: 'delegar', para: 'ana' };
    expect(ultimaPassagemComTexto([comTexto, semTexto])).toBeNull();
    expect(ultimaPassagemComTexto([comTexto])?.resumo).toBe('Precisa de pneu');
    expect(
      ultimaPassagemComTexto([
        comTexto,
        { ts: '2026-12-02T11:00:00.000Z', tipo: 'delegar', para: 'carla', nota: 'Novo destino' },
      ])?.para,
    ).toBe('carla');
  });
});

describe('montarResumoPassagem', () => {
  it('monta até 3 linhas com veículo estruturado, resumo salvo e pendente', () => {
    const texto = montarResumoPassagem({
      conversa: { etiquetas: ['pneu', 'orcamento'] },
      veiculo: { placa: 'ABC1D23', marca: 'Honda', modelo: 'Civic', ano: 2021 },
      ultimoResumo: 'Cliente pediu preço de pneu 205/55.',
      departamentoAtual: 'Vendas',
      pendente: 'Qual o valor com a montagem?',
    });
    const linhas = texto.split('\n');
    expect(linhas).toHaveLength(3);
    expect(linhas[0]).toContain('Vendas');
    expect(linhas[0]).toContain('ABC1D23');
    expect(linhas[0]).toContain('Civic 2021');
    expect(linhas[0]).toContain('pneu');
    expect(linhas[1]).toContain('preço de pneu');
    expect(linhas[2]).toBe('Pendente: Qual o valor com a montagem?');
  });

  it('aceita veículo em texto livre legado e tolera fontes ausentes', () => {
    expect(montarResumoPassagem({ conversa: {}, veiculo: 'Civic 2021 · ABC-1234' })).toBe('Civic 2021 · ABC-1234');
    expect(montarResumoPassagem({})).toBe('');
    expect(montarResumoPassagem({ conversa: null, veiculo: null, ultimoResumo: null, pendente: null })).toBe('');
    expect(montarResumoPassagem({ ultimoResumo: 'Só o resumo.' })).toBe('Só o resumo.');
  });

  it('sem pendência, não inventa linha de pendente', () => {
    const texto = montarResumoPassagem({ departamentoAtual: 'Oficina', pendente: null });
    expect(texto).not.toContain('Pendente');
  });
});

describe('ultimaPerguntaSemResposta', () => {
  it('pega a última fala do cliente quando nada nosso veio depois', () => {
    expect(
      ultimaPerguntaSemResposta([
        { fromMe: false, text: 'Oi, tudo bem?' },
        { fromMe: true, text: 'Tudo! Como posso ajudar?' },
        { fromMe: false, text: 'Quanto custa alinhar?' },
      ]),
    ).toBe('Quanto custa alinhar?');
  });

  it('respondida, vazia ou só nossa devolve null', () => {
    expect(ultimaPerguntaSemResposta([{ fromMe: false, text: 'Oi' }, { fromMe: true, text: 'Oi!' }])).toBeNull();
    expect(ultimaPerguntaSemResposta([{ fromMe: false, text: '  ' }])).toBeNull();
    expect(ultimaPerguntaSemResposta([])).toBeNull();
  });
});

describe('regra do resumo na delegação', () => {
  it('sem resumo e sem confirmação recusa com a mensagem da confirmação', () => {
    expect(erroDelegacaoSemResumo({})).toBe(MSG_DELEGAR_SEM_RESUMO);
    expect(erroDelegacaoSemResumo({ resumo: '  ' })).toBe(MSG_DELEGAR_SEM_RESUMO);
  });

  it('com resumo, com nota legada ou com confirmação explícita passa', () => {
    expect(erroDelegacaoSemResumo({ resumo: 'Precisa de pneu.' })).toBeNull();
    expect(erroDelegacaoSemResumo({ nota: 'Precisa de pneu.' })).toBeNull();
    expect(erroDelegacaoSemResumo({ confirmadoSemResumo: true })).toBeNull();
    expect(resumoEfetivoDelegacao({ nota: 'legado' })).toBe('legado');
  });

  it('nota interna e notificação carregam motivo e resumo', () => {
    expect(textoNotaDelegacao({ resumo: 'Só Oficina.', motivo: 'precisa de pneu' })).toBe('[Delegação · precisa de pneu] Só Oficina.');
    expect(textoNotaDelegacao({ resumo: 'Só Oficina.' })).toBe('[Delegação] Só Oficina.');
    expect(textoNotaDelegacao({})).toBeNull();
    expect(textoNotificacaoDelegacao({ resumo: 'Só Oficina.', motivo: 'precisa de pneu' })).toBe('Delegou conversa (precisa de pneu): Só Oficina.');
    expect(textoNotificacaoDelegacao({})).toBe('Delegou uma conversa para você');
  });

  it('round-robin grava o resumo automático do departamento', () => {
    expect(resumoRoundRobin('Oficina')).toBe('Atribuída automaticamente pelo round-robin de Oficina');
  });
});
