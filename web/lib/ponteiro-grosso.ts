// Dispositivo de toque (ponteiro grosso, ex.: teclado de celular): nele o Enter
// não tem Shift+Enter por perto, então o Enter quebra linha e o botão Enviar manda.
// Consultado na hora do keydown (não no render), então é seguro no SSR.
export function ehPonteiroGrosso(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(pointer: coarse)").matches
  );
}
