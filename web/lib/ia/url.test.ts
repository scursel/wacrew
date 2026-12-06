import { describe, expect, it } from "vitest";
import { validarUrlIA, validarUrl9router } from "./url";

describe("validarUrlIA", () => {
  it("aceita https normal e normaliza sem barra final", () => {
    expect(validarUrlIA("https://example.com/").href).toBe("https://example.com");
  });

  it("rejeita protocolo que não seja http(s)", () => {
    expect(() => validarUrlIA("ftp://example.com")).toThrow(/http/);
    expect(() => validarUrlIA("file:///etc/passwd")).toThrow(/http/);
  });

  it("bloqueia metadata e link-local", () => {
    expect(() => validarUrlIA("http://metadata.google.internal/computeMetadata")).toThrow(/metadata/);
    expect(() => validarUrlIA("http://169.254.169.254/")).toThrow(/metadata/);
    expect(() => validarUrlIA("http://169.254.10.10/")).toThrow(/local/);
  });

  it("bloqueia a porta 4310 mesmo com loopback liberado", () => {
    expect(() => validarUrlIA("http://127.0.0.1:4310/reset-session", { permitirLoopback: true })).toThrow(/4310/);
    expect(() => validarUrl9router("http://localhost:4310/v1")).toThrow(/4310/);
  });

  it("sem permissão de loopback, recusa 127.0.0.1/::1; com permissão, aceita (porta != 4310)", () => {
    expect(() => validarUrlIA("http://127.0.0.1:20128/v1")).toThrow(/loopback/);
    expect(validarUrl9router("http://127.0.0.1:20128/v1").port).toBe("20128");
    expect(validarUrl9router("http://localhost:20128/v1").href).toBe("http://localhost:20128/v1");
  });

  it("reconhece IPv6-mapped loopback", () => {
    expect(() => validarUrlIA("http://[::ffff:127.0.0.1]:20128/v1")).toThrow(/loopback/);
  });
});
