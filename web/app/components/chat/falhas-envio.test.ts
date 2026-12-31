import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { identidadeConta } from '@/lib/equipe/conta';
import { chaveConversa, erroDeEnvio, gravarFalhas, incluirFalha, lerFalhas } from './falhas-envio';
import { campoDaReserva, gravarRascunho, legendaDoAnexo, lerRascunho, mencoesDoTexto, removerRascunho, reservaEnvio } from './rascunhos';

const chave = chaveConversa('ana', 'oficina--dm-5511999999999');
const falha = {
  id: 'a',
  text: 'Olá',
  quotedId: '123',
  mentions: ['456@lid'],
  error: 'Sem conexão',
};
const dados = new Map<string, string>();

beforeEach(() => {
  dados.clear();
  vi.stubGlobal('window', {
    localStorage: {
      getItem: (k: string) => dados.get(k) ?? null,
      setItem: (k: string, v: string) => dados.set(k, v),
      removeItem: (k: string) => dados.delete(k),
    },
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('falhas de envio', () => {
  it('recupera texto e legenda do campo principal sobre uma cópia local antiga', () => {
    dados.set(chave, 'Texto antigo');
    expect(lerRascunho(chave, campoDaReserva({ ...falha, anexos: [] }))).toBe('Olá');
    const file = new File(['anexo'], 'arquivo.txt');
    const anexo = { file, id: falha.id, caption: '' };
    const recuperado = campoDaReserva({ ...falha, file, anexos: [anexo] });
    const campo = lerRascunho(chave, recuperado);
    expect(legendaDoAnexo('document', '', campo)).toEqual({ legenda: falha.text, usouCampo: true });
    expect(campoDaReserva({ ...falha, file, anexos: [{ ...anexo, caption: 'Editada' }] })).toBeUndefined();
    expect(campoDaReserva({ ...falha, file, anexos: [anexo], campo: '' })).toBe('');
  });

  it('restaura o atalho expandido e separa o rascunho da legenda própria mesmo se forem iguais', () => {
    const file = new File(['anexo'], 'arquivo.txt');
    const editada = { ...falha, text: '/oi', campo: 'Olá 😀', anexos: [] };
    expect(campoDaReserva(editada)).toBe('Olá 😀');
    const anexo = { file, id: falha.id, caption: '' };
    expect(campoDaReserva({ ...editada, file, anexos: [anexo] })).toBe('Olá 😀');
    expect(campoDaReserva({ ...falha, file, campo: falha.text, anexos: [{ ...anexo, caption: falha.text }] })).toBeUndefined();
  });

  it('recupera o JID selecionado sem incluir menções removidas ou nomes apenas digitados', () => {
    const escolhidas = new Map([['Ana', '1@lid'], ['Bia', '2@s.whatsapp.net']]);
    const reserva = mencoesDoTexto('Oi @Ana e @Caio', escolhidas);
    escolhidas.clear();
    expect([...structuredClone(reserva)]).toEqual([['Ana', '1@lid']]);
    expect(mencoesDoTexto('Oi', reserva).size).toBe(0);
  });

  it('o áudio ignora o texto da conversa e nunca o consome como legenda', () => {
    const file = new File(['ptt'], 'audio.webm', { type: 'audio/webm' });
    const item = { ...falha, text: '', file, anexos: [{ id: falha.id, file, caption: '' }] };
    expect(campoDaReserva(item)).toBeUndefined();
    expect(legendaDoAnexo('audio', '', 'meu rascunho')).toEqual({ legenda: '', usouCampo: false });
    expect(legendaDoAnexo('image', 'legenda', 'outro texto')).toEqual({ legenda: 'legenda', usouCampo: false });
  });

  it('só inicia a gravação seguinte depois de terminar a limpeza da mesma reserva', async () => {
    const aberturas: { onerror?: () => void; error: Error }[] = [];
    vi.stubGlobal('indexedDB', { open() {
      const req = { error: new Error('indisponível') };
      aberturas.push(req);
      return req;
    } });
    const apagar = reservaEnvio(chave, null).catch(() => {});
    const gravar = reservaEnvio(chave, { ...falha, anexos: [] }).catch(() => {});
    await Promise.resolve();
    expect(aberturas).toHaveLength(1);
    aberturas[0]!.onerror!();
    await apagar;
    await vi.waitFor(() => expect(aberturas).toHaveLength(2));
    aberturas[1]!.onerror!();
    await gravar;
  });
  it('limpa a chave da aba mesmo quando o acesso ao armazenamento local é bloqueado', () => {
    const aba = window.localStorage;
    vi.stubGlobal('window', { get localStorage() { throw new Error('bloqueado'); }, sessionStorage: aba });
    expect(gravarRascunho(chave, 'oi')).toBe('aba');
    removerRascunho(chave, 'oi');
    expect(aba.getItem(chave)).toBeNull();
  });
  it('recupera a última edição na aba quando a cota acaba e limpa só o texto concluído', () => {
    const aba = new Map<string, string>();
    vi.stubGlobal('window', {
      localStorage: { ...window.localStorage, setItem: () => { throw new Error('Sem espaço'); } },
      sessionStorage: {
        getItem: (k: string) => aba.get(k) ?? null,
        setItem: (k: string, v: string) => aba.set(k, v),
        removeItem: (k: string) => aba.delete(k),
      },
    });
    dados.set(chave, 'Versão antiga');
    expect(gravarRascunho(chave, 'Versão nova')).toBe('aba');
    removerRascunho(chave, 'Versão antiga');
    expect(lerRascunho(chave)).toBe('Versão nova');
    expect(lerRascunho('outra')).toBe('');
    removerRascunho(chave, 'Versão nova');
    expect(lerRascunho(chave)).toBe('');
    expect(aba.size).toBe(0);
    expect(dados.size).toBe(0);
  });
  it('restaura texto, citação e menções só na conta, linha e conversa originais', () => {
    gravarFalhas(chave, [falha]);
    expect(lerFalhas(chave)).toEqual([falha]);
    expect(lerFalhas(chaveConversa('bia', 'oficina--dm-5511999999999'))).toEqual([]);
    expect(lerFalhas(chaveConversa('ana', 'dm-5511999999999'))).toEqual([]);
    expect(lerFalhas(chaveConversa('ana', 'oficina--grupo'))).toEqual([]);
    expect(chaveConversa('@dono', 'teste', 'operador')).not.toBe(
      chaveConversa('operador', 'teste'),
    );
    expect(chaveConversa('@dono', 'teste', 'loja2')).not.toBe(
      chaveConversa('@dono', 'teste', 'loja1'),
    );
  });

  it('não duplica tentativas iguais, preserva outras citações e limpa no último sucesso ou descarte', () => {
    gravarFalhas(chave, [falha, { ...falha, id: 'b', quotedId: '789' }]);
    const repetida = { ...falha, id: 'c', error: 'Ainda sem conexão' };
    gravarFalhas(chave, incluirFalha(lerFalhas(chave), repetida));
    expect(lerFalhas(chave).map((f) => f.id)).toEqual(['b', 'c']);
    gravarFalhas(
      chave,
      lerFalhas(chave).filter((f) => f.id !== 'b'),
    );
    expect(lerFalhas(chave)).toEqual([repetida]);
    gravarFalhas(chave, []);
    expect(dados.has(chave)).toBe(false);
  });

  it('conserva o nome do arquivo e a legenda sem reidratar um arquivo inexistente', () => {
    const file = new File(['conteúdo privado'], 'foto.jpg');
    gravarFalhas(chave, [{ ...falha, arquivo: file.name, file }]);
    expect(lerFalhas(chave)).toEqual([{ ...falha, arquivo: file.name }]);
    gravarFalhas(chave, [{ ...falha, arquivo: file.name, file, text: '' }]);
    expect(lerFalhas(chave)[0]?.arquivo).toBe('foto.jpg');
  });

  it('tolera JSON quebrado e descarta itens inválidos sem perder os demais', () => {
    dados.set(chave, '{');
    expect(lerFalhas(chave)).toEqual([]);
    dados.set(
      chave,
      JSON.stringify([null, { ...falha, file: {} }, { ...falha, mentions: [1] }, falha, falha]),
    );
    expect(lerFalhas(chave)).toEqual([falha]);
  });

  it('sobrevive a armazenamento cheio ou bloqueado', () => {
    const falhar = () => {
      throw new Error('Sem espaço');
    };
    vi.stubGlobal('window', { localStorage: { setItem: falhar, removeItem: falhar } });
    expect(gravarFalhas(chave, [falha])).toBe(false);
    expect(gravarFalhas(chave, [])).toBe(false);
    vi.stubGlobal('window', {
      get localStorage() {
        return falhar();
      },
    });
    expect(lerFalhas(chave)).toEqual([]);
    expect(gravarFalhas(chave, [falha])).toBe(false);
  });
  it('orienta a conferir o envio quando a conexão cai e preserva o motivo enviado pelo servidor', () => {
    expect(erroDeEnvio(new TypeError('Failed to fetch'))).toContain('Confira a conversa');
    expect(erroDeEnvio(new Error('Mensagem repetida'))).toBe('Mensagem repetida');
  });
});

describe('identidade imutável da conta nas chaves', () => {
  it('login recriado (outra versão) não recupera falhas, rascunhos e notas do anterior', () => {
    const antiga = chaveConversa('ana', 'dm-5511', null, 1700000000001);
    const recriada = chaveConversa('ana', 'dm-5511', null, 1700000000002);
    expect(antiga).not.toBe(recriada);
    gravarFalhas(antiga, [falha]);
    expect(lerFalhas(recriada)).toEqual([]);
    expect(lerFalhas(antiga)).toEqual([falha]);
  });

  it('mesma conta e versão mantém a chave; dono segue pelo login do painel', () => {
    expect(chaveConversa('ana', 'dm-1', null, 42)).toBe(chaveConversa('ana', 'dm-1', null, 42));
    expect(chaveConversa('ana', 'dm-1', null, 42)).not.toBe(chaveConversa('bia', 'dm-1', null, 42));
    expect(identidadeConta('@dono', 'operador', null)).toBe('@dono:operador');
    expect(identidadeConta('ana', null, 42)).toBe('ana@42');
    // Sem versão (conta não encontrada), cai no login cru — comportamento antigo.
    expect(identidadeConta('ana', null, null)).toBe('ana');
    expect(chaveConversa('@dono', 'teste', 'loja1')).not.toBe(chaveConversa('loja1', 'teste', null, 7));
  });
});
