import { describe, expect, it } from "vitest";
import { atributosDoCampo } from "./campo-envio";

describe("atributosDoCampo", () => {
  it("keeps the box in the tab order while sending", () => {
    expect(atributosDoCampo({ sending: true, semDestino: false })).toEqual({
      readOnly: true,
      disabled: false,
    });
  });

  it("disables the box only when the chat has no destination", () => {
    expect(atributosDoCampo({ sending: false, semDestino: true })).toEqual({
      readOnly: false,
      disabled: true,
    });
  });

  it("leaves the box editable when idle", () => {
    expect(atributosDoCampo({ sending: false, semDestino: false })).toEqual({
      readOnly: false,
      disabled: false,
    });
  });
});
