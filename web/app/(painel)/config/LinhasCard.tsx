"use client";

import { useCallback, useEffect, useState } from "react";
import { mensagemDe, pedirJson } from "@/app/components/pedirJson";
import { SeloLinha } from "@/app/components/caixa/SeloLinha";
import { Aviso, Badge, BotaoConfirmar, Button, Card, Icone, Input, Select } from "@/app/components/ui";
import { ANCORA_CARD } from "./secoes";

interface LinhaApi {
  id: string;
  rotulo: string;
  cor: string;
  ultimos4: string;
  controlPort: number;
  padrao: boolean;
  ativa: boolean;
  saude: "desativada" | "coletor-fora" | "conectada" | "aguardando" | "desconectada";
}

const SAUDE: Record<LinhaApi["saude"], { rotulo: string; badge: "ok" | "accent" | "danger" | "neutral" }> = {
  conectada: { rotulo: "Conectada", badge: "ok" },
  aguardando: { rotulo: "Aguardando pareamento", badge: "accent" },
  desconectada: { rotulo: "Desconectada", badge: "danger" },
  "coletor-fora": { rotulo: "Coletor fora do ar", badge: "danger" },
  desativada: { rotulo: "Desativada", badge: "neutral" },
};

const CORES = ["accent", "warn", "ok", "danger"] as const;

/**
 * Linhas de WhatsApp da loja (multi-linha, fatia 8): listar, rotular, escolher
 * a cor, ver a saúde e ativar/desativar cada número. Criar uma linha grava o
 * registro e o supervisor sobe o coletor dela sozinho; o pareamento (QR ou
 * código) acontece na aba da linha, em Conexão. Com 1 linha, a tela mostra só
 * ela e o formulário de nova linha, como pede o desenho.
 */
export function LinhasCard() {
  const [linhas, setLinhas] = useState<LinhaApi[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [novoRotulo, setNovoRotulo] = useState("");
  const [novoUltimos4, setNovoUltimos4] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [editando, setEditando] = useState<Record<string, { rotulo: string; cor: string; ultimos4: string }>>({});

  const recarregar = useCallback(async () => {
    try {
      const d = await pedirJson<{ linhas: LinhaApi[] }>("/api/linhas");
      setLinhas(d.linhas);
      setErro(null);
    } catch (e) {
      setErro(mensagemDe(e));
    }
  }, []);

  useEffect(() => {
    void recarregar();
  }, [recarregar]);

  async function salvar(linha: LinhaApi) {
    const ed = editando[linha.id] ?? { rotulo: linha.rotulo, cor: linha.cor, ultimos4: linha.ultimos4 };
    setOcupado(true);
    setErro(null);
    try {
      await pedirJson("/api/linhas", {
        metodo: "PATCH",
        corpo: { id: linha.id, rotulo: ed.rotulo, cor: ed.cor, ultimos4: ed.ultimos4.replace(/\D/g, "").slice(0, 4) },
      });
      await recarregar();
    } catch (e) {
      setErro(mensagemDe(e));
    } finally {
      setOcupado(false);
    }
  }

  async function alternar(linha: LinhaApi) {
    setOcupado(true);
    setErro(null);
    try {
      await pedirJson("/api/linhas", { metodo: "PATCH", corpo: { id: linha.id, ativa: !linha.ativa } });
      await recarregar();
    } catch (e) {
      setErro(mensagemDe(e));
    } finally {
      setOcupado(false);
    }
  }

  async function criar() {
    if (!novoRotulo.trim()) return;
    setOcupado(true);
    setErro(null);
    try {
      await pedirJson("/api/linhas", {
        metodo: "POST",
        corpo: { rotulo: novoRotulo.trim(), ultimos4: novoUltimos4.replace(/\D/g, "").slice(0, 4) },
      });
      setNovoRotulo("");
      setNovoUltimos4("");
      await recarregar();
    } catch (e) {
      setErro(mensagemDe(e));
    } finally {
      setOcupado(false);
    }
  }

  return (
    <Card id="linhas" largura="inteiro" className={ANCORA_CARD} titulo="Linhas de WhatsApp" icone={<Icone nome="call" />}>
      <div className="space-y-4">
        <p className="text-[13.5px] leading-relaxed text-fg-dim">
          Cada linha é um número da loja (Vendas, Oficina…) atendendo na mesma Caixa. As respostas saem
          sempre pelo número que o cliente chamou. O pareamento de cada linha (QR ou código) acontece na
          aba dela, em <strong className="font-medium text-fg">Conexão</strong> aqui de Configurações.
        </p>
        {erro && (
          <Aviso tom="erro" aoFechar={() => setErro(null)}>
            {erro}
          </Aviso>
        )}
        {linhas === null ? (
          <p className="text-[13.5px] text-fg-dim">Carregando linhas…</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {linhas.map((linha) => {
              const ed = editando[linha.id] ?? { rotulo: linha.rotulo, cor: linha.cor, ultimos4: linha.ultimos4 };
              const saude = SAUDE[linha.saude];
              return (
                <li key={linha.id} className="flex flex-col gap-2.5 rounded-card border border-line bg-surface-2/40 px-3.5 py-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <SeloLinha rotulo={ed.rotulo || linha.rotulo} cor={ed.cor} />
                    <Badge variant={saude.badge} dot>
                      {saude.rotulo}
                    </Badge>
                    {linha.padrao && <Badge variant="neutral">principal</Badge>}
                    {linha.ultimos4 && (
                      <span className="font-mono text-[12px] tabular-nums text-fg-faint">••{linha.ultimos4}</span>
                    )}
                    <span className="ml-auto">
                      {!linha.padrao &&
                        (linha.ativa ? (
                          <BotaoConfirmar
                            variante="ghost"
                            pergunta={`Desativar a linha ${linha.rotulo}? O coletor dela para; as conversas ficam guardadas.`}
                            confirmar="Desativar"
                            disabled={ocupado}
                            aoConfirmar={() => void alternar(linha)}
                          >
                            Desativar
                          </BotaoConfirmar>
                        ) : (
                          <Button type="button" size="sm" variant="subtle" disabled={ocupado} onClick={() => void alternar(linha)} className="min-h-10">
                            Ativar
                          </Button>
                        ))}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Input
                      aria-label={`Nome da linha ${linha.rotulo}`}
                      value={ed.rotulo}
                      disabled={ocupado}
                      onChange={(e) =>
                        setEditando((cur) => ({ ...cur, [linha.id]: { ...ed, rotulo: e.target.value } }))
                      }
                      className="min-h-10 w-44 max-w-full"
                    />
                    <Select
                      tamanho="sm"
                      aria-label={`Cor da linha ${linha.rotulo}`}
                      value={ed.cor}
                      disabled={ocupado}
                      onChange={(e) =>
                        setEditando((cur) => ({ ...cur, [linha.id]: { ...ed, cor: e.target.value } }))
                      }
                      className="min-h-10"
                    >
                      {CORES.map((c) => (
                        <option key={c} value={c}>
                          {c === "accent" ? "Azul" : c === "warn" ? "Amarelo" : c === "ok" ? "Verde" : "Vermelho"}
                        </option>
                      ))}
                    </Select>
                    <Input
                      aria-label={`Últimos 4 dígitos da linha ${linha.rotulo}`}
                      value={ed.ultimos4}
                      disabled={ocupado}
                      inputMode="numeric"
                      placeholder="Últimos 4 dígitos"
                      onChange={(e) =>
                        setEditando((cur) => ({ ...cur, [linha.id]: { ...ed, ultimos4: e.target.value.replace(/\D/g, "").slice(0, 4) } }))
                      }
                      className="min-h-10 w-40 max-w-full"
                    />
                    <Button
                      type="button"
                      size="sm"
                      variant="subtle"
                      disabled={ocupado || !ed.rotulo.trim()}
                      onClick={() => void salvar(linha)}
                      className="min-h-10"
                    >
                      Salvar
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3.5">
          <Input
            aria-label="Nome da nova linha"
            value={novoRotulo}
            disabled={ocupado}
            placeholder="Nome da nova linha (ex.: Oficina)"
            onChange={(e) => setNovoRotulo(e.target.value)}
            className="min-h-10 w-56 max-w-full"
          />
          <Input
            aria-label="Últimos 4 dígitos da nova linha"
            value={novoUltimos4}
            disabled={ocupado}
            inputMode="numeric"
            placeholder="Últimos 4 dígitos"
            onChange={(e) => setNovoUltimos4(e.target.value.replace(/\D/g, "").slice(0, 4))}
            className="min-h-10 w-40 max-w-full"
          />
          <Button
            type="button"
            size="sm"
            variant="primary"
            disabled={ocupado || !novoRotulo.trim()}
            onClick={() => void criar()}
            className="min-h-10"
          >
            <Icone nome="plus" tamanho={14} />
            Adicionar linha
          </Button>
        </div>
        <p className="text-[12.5px] leading-relaxed text-fg-faint">
          Ao adicionar, o coletor da linha nova sobe sozinho e aparece em Conexão aguardando o pareamento.
          Desativar para o coletor dela na hora — as conversas continuam guardadas.
        </p>
      </div>
    </Card>
  );
}
