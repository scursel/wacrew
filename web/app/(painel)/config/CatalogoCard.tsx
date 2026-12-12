"use client";

import { useEffect, useState } from "react";
import { mensagemDe, pedirJson, useCarregar } from "@/app/components/pedirJson";
import {
  Aviso,
  BotaoConfirmar,
  Button,
  Card,
  EmptyState,
  Field,
  Icone,
  Input,
  Select,
  Textarea,
  Toggle,
} from "@/app/components/ui";
import {
  CATEGORIAS_SUGERIDAS,
  resumoPrecoItem,
  type EntradaItemCatalogo,
  type ItemCatalogo,
  type TipoPreco,
} from "@/lib/catalogo-busca";
import { Carregando, FalhaAoCarregar } from "./partes";
import { ANCORA_CARD, type AoResumir } from "./secoes";

const TIPOS_PRECO: Array<{ valor: TipoPreco; rotulo: string }> = [
  { valor: "fechado", rotulo: "Preço fechado" },
  { valor: "a_partir_de", rotulo: "A partir de" },
  { valor: "consultar", rotulo: "Consultar (sem preço)" },
];

function centavosDeReais(texto: string): number | null {
  const limpo = texto.replace(/[^\d,.-]/g, "").trim();
  if (!limpo) return null;
  const valor = Number(limpo.includes(".") && limpo.includes(",") ? limpo.replace(/\./g, "").replace(",", ".") : limpo.replace(",", "."));
  return Number.isFinite(valor) && valor > 0 ? Math.round(valor * 100) : null;
}

function reaisDeCentavos(centavos?: number): string {
  return centavos !== undefined ? (centavos / 100).toFixed(2).replace(".", ",") : "";
}

function dataCurta(iso: string): string {
  const ms = Date.parse(iso);
  return Number.isFinite(ms)
    ? new Date(ms).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric" })
    : iso;
}

/** Catálogo rápido de preços/serviços (só o dono edita; a equipe consulta na conversa com /preco). */
export function CatalogoCard({ aoResumir }: { aoResumir: AoResumir }) {
  const { dados, erro, recarregar, definir } = useCarregar<{ itens: ItemCatalogo[] }>("/api/catalogo");
  const itens = dados?.itens ?? null;
  const [formAberto, setFormAberto] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [servico, setServico] = useState("");
  const [categoria, setCategoria] = useState<string>("pneu");
  const [medida, setMedida] = useState("");
  const [marca, setMarca] = useState("");
  const [tipoPreco, setTipoPreco] = useState<TipoPreco>("fechado");
  const [preco, setPreco] = useState("");
  const [prazo, setPrazo] = useState("");
  const [garantia, setGarantia] = useState("");
  const [incluso, setIncluso] = useState("");
  const [naoIncluso, setNaoIncluso] = useState("");
  const [ativo, setAtivo] = useState(true);
  const [salvando, setSalvando] = useState(false);
  const [erroAcao, setErroAcao] = useState<string | null>(null);
  const [csvImportar, setCsvImportar] = useState("");
  const [importando, setImportando] = useState(false);
  const [avisoImportacao, setAvisoImportacao] = useState<string | null>(null);

  useEffect(() => {
    if (itens) aoResumir("catalogo", { texto: String(itens.length) });
  }, [aoResumir, itens]);

  function limparForm() {
    setEditId(null);
    setServico("");
    setCategoria("pneu");
    setMedida("");
    setMarca("");
    setTipoPreco("fechado");
    setPreco("");
    setPrazo("");
    setGarantia("");
    setIncluso("");
    setNaoIncluso("");
    setAtivo(true);
    setErroAcao(null);
    setFormAberto(false);
  }

  function editar(item: ItemCatalogo) {
    setEditId(item.id);
    setServico(item.servico);
    setCategoria(item.categoria);
    setMedida(item.medida ?? "");
    setMarca(item.marca ?? "");
    setTipoPreco(item.tipoPreco);
    setPreco(reaisDeCentavos(item.precoCentavos));
    setPrazo(item.prazoTipico ?? "");
    setGarantia(item.garantia ?? "");
    setIncluso(item.incluso ?? "");
    setNaoIncluso(item.naoIncluso ?? "");
    setAtivo(item.ativo);
    setErroAcao(null);
    setFormAberto(true);
  }

  async function salvar(e: React.FormEvent) {
    e.preventDefault();
    if (salvando) return;
    setSalvando(true);
    setErroAcao(null);
    const centavos = tipoPreco === "consultar" ? null : centavosDeReais(preco);
    if (tipoPreco !== "consultar" && centavos === null) {
      setErroAcao("Informe o preço (ex.: 549,00) ou escolha “Consultar”.");
      setSalvando(false);
      return;
    }
    const entrada: EntradaItemCatalogo & { id?: string } = {
      ...(editId ? { id: editId } : {}),
      servico,
      categoria,
      medida: medida.trim() || undefined,
      marca: marca.trim() || undefined,
      tipoPreco,
      precoCentavos: centavos,
      prazoTipico: prazo.trim() || undefined,
      garantia: garantia.trim() || undefined,
      incluso: incluso.trim() || undefined,
      naoIncluso: naoIncluso.trim() || undefined,
      ativo,
    };
    try {
      const res = await pedirJson<{ ok: boolean; item: ItemCatalogo }>("/api/catalogo", {
        corpo: { acao: "salvar", item: entrada },
      });
      void res;
      await recarregar();
      limparForm();
    } catch (err) {
      setErroAcao(mensagemDe(err));
    } finally {
      setSalvando(false);
    }
  }

  async function remover(id: string) {
    setErroAcao(null);
    try {
      const res = await pedirJson<{ ok: boolean }>("/api/catalogo", { corpo: { acao: "remover", id } });
      void res;
      await recarregar();
      if (editId === id) limparForm();
    } catch (err) {
      setErroAcao(mensagemDe(err));
      throw err;
    }
  }

  async function importar() {
    if (importando || !csvImportar.trim()) return;
    setImportando(true);
    setErroAcao(null);
    setAvisoImportacao(null);
    try {
      const res = await pedirJson<{ ok: boolean; criados: number; atualizados: number; erros: string[] }>("/api/catalogo", {
        corpo: { acao: "importar", csv: csvImportar },
      });
      await recarregar();
      setCsvImportar("");
      setAvisoImportacao(
        `${res.criados} ${res.criados === 1 ? "item criado" : "itens criados"}, ${res.atualizados} atualizados` +
          (res.erros.length ? `. Problemas: ${res.erros.join("; ")}` : "."),
      );
    } catch (err) {
      setErroAcao(mensagemDe(err));
    } finally {
      setImportando(false);
    }
  }

  return (
    <Card
      id="catalogo"
      largura="inteiro"
      className={ANCORA_CARD}
      titulo="Preços e serviços"
      icone={<Icone nome="tag" />}
      acoes={
        itens && !formAberto ? (
          <span className="flex flex-wrap items-center gap-1.5">
            <a
              href="/api/catalogo?formato=csv"
              className="inline-flex h-8 items-center rounded-control border border-line bg-surface-2 px-3 text-[12.5px] font-medium text-fg hover:bg-elevated"
            >
              Exportar CSV
            </a>
            <Button type="button" size="sm" variant="subtle" onClick={() => setFormAberto(true)}>
              + Novo item
            </Button>
          </span>
        ) : undefined
      }
      rodape={
        <span className="text-[12.5px] text-fg-faint">
          Na conversa, <code className="rounded-tag bg-elevated px-1.5 py-0.5 font-mono text-fg">/preco 205/55 R16</code> sugere o
          item com o preço daqui. Item em “consultar” nunca ganha preço inventado.
        </span>
      }
    >
      {erro ? (
        <FalhaAoCarregar erro={erro} aoTentar={() => void recarregar()} />
      ) : !itens ? (
        <Carregando linhas={3} rotulo="Carregando preços e serviços…" />
      ) : (
        <div className="space-y-5">
          {erroAcao && (
            <Aviso tom="erro" aoFechar={() => setErroAcao(null)}>
              {erroAcao}
            </Aviso>
          )}
          {avisoImportacao && (
            <Aviso tom="ok" aoFechar={() => setAvisoImportacao(null)}>
              {avisoImportacao}
            </Aviso>
          )}

          {formAberto && (
            <form onSubmit={(e) => void salvar(e)} className="grid gap-3 rounded-card border border-line bg-surface-2 p-4 sm:grid-cols-2">
              <Field label="Serviço ou peça" htmlFor="cat-servico">
                <Input id="cat-servico" value={servico} onChange={(e) => setServico(e.target.value)} placeholder="ex.: Pneu" required />
              </Field>
              <Field label="Categoria" htmlFor="cat-categoria">
                <Input
                  id="cat-categoria"
                  value={categoria}
                  onChange={(e) => setCategoria(e.target.value)}
                  placeholder="pneu, freios, óleo…"
                  list="cat-categorias-sugeridas"
                />
                <datalist id="cat-categorias-sugeridas">
                  {CATEGORIAS_SUGERIDAS.map((c) => (
                    <option key={c} value={c} />
                  ))}
                </datalist>
              </Field>
              <Field label="Medida do pneu (quando aplicável)" htmlFor="cat-medida">
                <Input id="cat-medida" value={medida} onChange={(e) => setMedida(e.target.value)} placeholder="ex.: 205/55 R16 91V" />
              </Field>
              <Field label="Marca (quando aplicável)" htmlFor="cat-marca">
                <Input id="cat-marca" value={marca} onChange={(e) => setMarca(e.target.value)} placeholder="ex.: Michelin" />
              </Field>
              <Field label="Tipo de preço" htmlFor="cat-tipo">
                <Select id="cat-tipo" value={tipoPreco} onChange={(e) => setTipoPreco(e.target.value as TipoPreco)}>
                  {TIPOS_PRECO.map((t) => (
                    <option key={t.valor} value={t.valor}>
                      {t.rotulo}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Preço (R$)" htmlFor="cat-preco" hint={tipoPreco === "consultar" ? "Sem preço: a conversa sugere consultar." : undefined}>
                <Input
                  id="cat-preco"
                  value={preco}
                  onChange={(e) => setPreco(e.target.value)}
                  placeholder="ex.: 549,00"
                  inputMode="decimal"
                  disabled={tipoPreco === "consultar"}
                />
              </Field>
              <Field label="Prazo típico" htmlFor="cat-prazo">
                <Input id="cat-prazo" value={prazo} onChange={(e) => setPrazo(e.target.value)} placeholder="ex.: mesmo dia" />
              </Field>
              <Field label="Garantia" htmlFor="cat-garantia">
                <Input id="cat-garantia" value={garantia} onChange={(e) => setGarantia(e.target.value)} placeholder="ex.: 12 meses" />
              </Field>
              <Field label="Incluso" htmlFor="cat-incluso">
                <Input id="cat-incluso" value={incluso} onChange={(e) => setIncluso(e.target.value)} placeholder="ex.: montagem e balanceamento" />
              </Field>
              <Field label="Não incluso" htmlFor="cat-nao-incluso">
                <Input id="cat-nao-incluso" value={naoIncluso} onChange={(e) => setNaoIncluso(e.target.value)} placeholder="ex.: alinhamento" />
              </Field>
              <div className="flex items-center gap-2 text-[13px] text-fg-soft sm:col-span-2">
                <Toggle checked={ativo} onChange={setAtivo} aria-label="Item ativo no catálogo" />
                <span>Visível na busca da conversa</span>
              </div>
              <div className="flex items-center gap-2 sm:col-span-2">
                <Button type="submit" size="sm" loading={salvando}>
                  {editId ? "Salvar alteração" : "Adicionar item"}
                </Button>
                <Button type="button" variant="ghost" size="sm" onClick={limparForm}>
                  Cancelar
                </Button>
              </div>
            </form>
          )}

          {itens.length === 0 ? (
            <EmptyState
              title="Nenhum preço cadastrado"
              description="Adicione pneu por medida, alinhamento, freios, óleo e peças. Na conversa, /preco busca aqui."
            />
          ) : (
            <ul className="divide-y divide-line rounded-card border border-line">
              {itens.map((item) => (
                <li key={item.id} className="flex items-start justify-between gap-3 px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[13.5px] font-medium text-fg">{item.servico}</span>
                      <span className="rounded-tag bg-elevated px-1.5 py-0.5 text-[11px] font-medium text-fg-dim">{item.categoria}</span>
                      {item.medida && <code className="font-mono text-[12px] text-fg-dim">{item.medida}</code>}
                      {item.marca && <span className="text-[12px] text-fg-faint">{item.marca}</span>}
                      {!item.ativo && (
                        <span className="rounded-tag bg-elevated px-1.5 py-0.5 text-[11px] font-medium text-fg-faint">inativo</span>
                      )}
                    </div>
                    <p className="mt-1 text-[13px] text-fg-dim">
                      <span className="font-medium text-fg">{resumoPrecoItem(item)}</span>
                      {item.prazoTipico && <span> · prazo: {item.prazoTipico}</span>}
                      {item.garantia && <span> · garantia: {item.garantia}</span>}
                    </p>
                    {(item.incluso || item.naoIncluso) && (
                      <p className="mt-0.5 text-[12px] text-fg-faint">
                        {item.incluso && <span>Incluso: {item.incluso}.</span>}{" "}
                        {item.naoIncluso && <span>Não incluso: {item.naoIncluso}.</span>}
                      </p>
                    )}
                    <p className="mt-0.5 text-[11.5px] text-fg-faint">Atualizado em {dataCurta(item.atualizadoEm)}</p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <Button type="button" variant="ghost" size="sm" onClick={() => editar(item)}>
                      Editar
                    </Button>
                    <BotaoConfirmar
                      variante="ghost"
                      pergunta={`Remover ${item.servico}?`}
                      confirmar="Remover"
                      aoConfirmar={() => remover(item.id)}
                    >
                      Remover…
                    </BotaoConfirmar>
                  </div>
                </li>
              ))}
            </ul>
          )}

          <div className="space-y-2 rounded-card border border-line bg-surface-2 p-4">
            <p className="text-[13px] font-medium text-fg">Importar CSV</p>
            <p className="text-[12.5px] text-fg-dim">
              Colunas: servico, categoria, medida, marca, tipo_preco (a partir de, fechado, consultar), preco, prazo, garantia, incluso,
              nao_incluso, observacao. Item com mesmo serviço+medida+marca é atualizado.
            </p>
            <Textarea
              aria-label="Conteúdo do CSV para importar"
              value={csvImportar}
              onChange={(e) => setCsvImportar(e.target.value)}
              rows={4}
              placeholder={"servico,categoria,medida,marca,tipo_preco,preco\nPneu,pneu,205/55 R16,Michelin,fechado,549.00"}
              className="font-mono text-[12px]"
            />
            <Button type="button" size="sm" variant="subtle" loading={importando} disabled={!csvImportar.trim()} onClick={() => void importar()}>
              Importar
            </Button>
          </div>
        </div>
      )}
    </Card>
  );
}
