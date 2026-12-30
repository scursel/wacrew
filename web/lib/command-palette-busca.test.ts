import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// Não há ambiente de DOM no vitest deste repo (node, sem jsdom/Playwright), então o
// contrato destes componentes é checado no código-fonte — mesmo padrão de
// command-palette-a11y.test.ts e ime-enter.test.ts.
const ler = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");
const paleta = ler("../app/components/CommandPalette.tsx");
const trilho = ler("../app/components/Trilho.tsx");

describe("CommandPalette: busca vinculada à consulta e lista limitada", () => {
  it("hits ficam vinculados à consulta que os gerou (corrida do debounce de 180 ms)", () => {
    expect(paleta).toContain("hitsDaConsulta(hits, q)");
    expect(paleta).toContain("setHits({ q, msgs: d?.resultados ?? [], veiculos: d?.veiculos ?? [] })");
  });

  it("erro invalida os hits da consulta; o abort da troca de texto não apaga nada", () => {
    expect(paleta).toContain("if (!ac.signal.aborted) setHits({ q, msgs: [], veiculos: [] });");
  });

  it("limita as opções montadas antes de pendurar os hits da busca", () => {
    expect(paleta).toContain(".slice(0, MAX_OPCOES_PALETA)");
  });

  it("pré-indexa as seções, sem indexOf dentro do map de render", () => {
    expect(paleta).toContain("agruparPorSecao(filtered)");
    expect(paleta).not.toContain("filtered.indexOf");
  });
});

describe("multi-linha: chave completa no ID, no destino e no hint", () => {
  it("opção de grupo na paleta", () => {
    expect(paleta).toContain("const chave = chaveDaConversa(g);");
    expect(paleta).toContain("id: `g-${chave}`");
    expect(paleta).toContain("run: go(`/g/${chave}`)");
    expect(paleta).toContain("hint: hintDoGrupo(g, multiLinha)");
  });

  it("clientes fixados no Trilho", () => {
    expect(trilho).toContain("chave: chaveDaConversa(g)");
    expect(trilho).toContain("href={rotas.chat(chave)}");
    expect(trilho).toContain("key={chave}");
  });
});

describe("Trilho: atalho do sistema no rótulo de acessibilidade", () => {
  it("não anuncia 'Command K' fixo — vale o atalho da plataforma", () => {
    expect(trilho).not.toContain("Command K");
    expect(trilho).toContain("useAtalhoDaPaleta()");
    expect(trilho).toContain("atalho ${atalho}");
  });
});

describe("CommandPalette: autoria por leitor no hint das mensagens", () => {
  it("aplica autoria() sobre o carimbo do hit, com fallback para senderName", () => {
    expect(paleta).toContain("autoria(m, leitor.donoLogin, false, leitor)?.quem ?? m.senderName");
  });

  it("o layout do painel passa o leitor (eu, donoLogin, equipe)", () => {
    const layout = ler("../app/(painel)/layout.tsx");
    expect(layout).toContain("<CommandPalette groups={groups} leitor={leitorPaleta} />");
    expect(layout).toContain("donoLogin: process.env.PANEL_USER?.trim() || null");
  });
});
