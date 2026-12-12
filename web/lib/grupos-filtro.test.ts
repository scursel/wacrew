import { describe, expect, it } from "vitest";
import { filtrarGrupos, type GrupoFiltravel } from "./grupos-filtro";

const grupos: GrupoFiltravel[] = [
  { slug: "familia-acao", name: "Família Ação" },
  { slug: "equipe-suporte", name: "Equipe Suporte" },
  { slug: "vendas", name: "Vendas 2026" },
];

describe("filtrarGrupos", () => {
  it("busca por nome ignora acento e caixa", () => {
    const r = filtrarGrupos(grupos, "familia acao");
    expect(r.total).toBe(1);
    expect(r.mostrados[0]?.slug).toBe("familia-acao");
  });

  it("busca também casa pelo slug", () => {
    const r = filtrarGrupos(grupos, "EQUIPE");
    expect(r.mostrados.map((g) => g.slug)).toEqual(["equipe-suporte"]);
  });

  it("limite corta a lista e avisa que truncou", () => {
    const r = filtrarGrupos(grupos, undefined, 2);
    expect(r.mostrados).toHaveLength(2);
    expect(r.total).toBe(3);
    expect(r.truncado).toBe(true);
  });

  it("busca vazia devolve tudo, sem truncar", () => {
    const r = filtrarGrupos(grupos, "   ", 100);
    expect(r.total).toBe(3);
    expect(r.truncado).toBe(false);
  });

  it("sem resultado devolve total 0, não erro", () => {
    expect(filtrarGrupos(grupos, "inexistente").total).toBe(0);
  });
});
