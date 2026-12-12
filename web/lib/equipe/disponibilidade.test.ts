import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { definirDisponibilidade, escolherProximoRoundRobin, lerDisponibilidade } from "./disponibilidade";

describe("disponibilidade e round-robin", () => {
  let dir = "";

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "wac-disp-"));
  });

  afterEach(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  it("persiste disponibilidade por login", async () => {
    await definirDisponibilidade("ana", "online", dir);
    await definirDisponibilidade("bruno", "ocupado", dir);
    expect(await lerDisponibilidade(dir)).toEqual({ ana: "online", bruno: "ocupado" });
  });

  it("faz rotação round-robin considerando apenas agentes online", async () => {
    await definirDisponibilidade("ana", "online", dir);
    await definirDisponibilidade("bruno", "ocupado", dir);
    await definirDisponibilidade("carla", "online", dir);

    const membros = ["ana", "bruno", "carla"];
    expect(await escolherProximoRoundRobin("oficina", membros, undefined, dir)).toBe("ana");
    expect(await escolherProximoRoundRobin("oficina", membros, undefined, dir)).toBe("carla");
    expect(await escolherProximoRoundRobin("oficina", membros, undefined, dir)).toBe("ana");
  });

  it("ausência de registro conta como online, como na API e na sidebar (F9)", async () => {
    const membros = ["ana", "bruno", "carla"];
    expect(await escolherProximoRoundRobin("oficina", membros, undefined, dir)).toBe("ana");
    expect(await escolherProximoRoundRobin("oficina", membros, undefined, dir)).toBe("bruno");
    expect(await escolherProximoRoundRobin("oficina", membros, undefined, dir)).toBe("carla");
    expect(await escolherProximoRoundRobin("oficina", membros, undefined, dir)).toBe("ana");
  });

  it("só ocupado/offline explícitos ficam fora; quem nunca definiu entra (F9)", async () => {
    await definirDisponibilidade("ana", "offline", dir);
    await definirDisponibilidade("carla", "ocupado", dir);
    const membros = ["ana", "bruno", "carla"];
    expect(await escolherProximoRoundRobin("oficina", membros, undefined, dir)).toBe("bruno");
    expect(await escolherProximoRoundRobin("oficina", membros, undefined, dir)).toBe("bruno");
  });

  it("cursor guarda o último login: membro que sai não pula nem repete ninguém (F9)", async () => {
    const todos = ["ana", "bruno", "carla"];
    expect(await escolherProximoRoundRobin("oficina", todos, undefined, dir)).toBe("ana");
    // Ana saiu do departamento: o próximo é o primeiro elegível, não quem ocupava o índice 1.
    expect(await escolherProximoRoundRobin("oficina", ["bruno", "carla"], undefined, dir)).toBe("bruno");
    expect(await escolherProximoRoundRobin("oficina", ["bruno", "carla"], undefined, dir)).toBe("carla");
  });

  it("cursor por login: membro novo no meio entra na rotação sem pular quem já estava (F9)", async () => {
    expect(await escolherProximoRoundRobin("vendas", ["ana", "carla"], undefined, dir)).toBe("ana");
    expect(await escolherProximoRoundRobin("vendas", ["ana", "carla"], undefined, dir)).toBe("carla");
    const comBruno = ["ana", "bruno", "carla"];
    expect(await escolherProximoRoundRobin("vendas", comBruno, undefined, dir)).toBe("ana");
    expect(await escolherProximoRoundRobin("vendas", comBruno, undefined, dir)).toBe("bruno");
    expect(await escolherProximoRoundRobin("vendas", comBruno, undefined, dir)).toBe("carla");
  });

  it("cursor legado em índice migra para login na primeira escolha (F9)", async () => {
    await mkdir(join(dir, ".equipe"), { recursive: true });
    await writeFile(join(dir, ".equipe", "round-robin.json"), JSON.stringify({ oficina: 1 }));
    const membros = ["ana", "bruno", "carla"];
    expect(await escolherProximoRoundRobin("oficina", membros, undefined, dir)).toBe("bruno");
    const gravado = JSON.parse(await readFile(join(dir, ".equipe", "round-robin.json"), "utf8")) as Record<string, unknown>;
    expect(gravado.oficina).toBe("bruno");
    expect(await escolherProximoRoundRobin("oficina", membros, undefined, dir)).toBe("carla");
  });

  it("retorna null quando nenhum membro está online", async () => {
    await definirDisponibilidade("ana", "offline", dir);
    expect(await escolherProximoRoundRobin("oficina", ["ana"], undefined, dir)).toBeNull();
  });
});
