/**
 * Atributos da caixa de resposta enquanto uma mensagem está sendo enviada.
 *
 * `disabled` tira o campo da ordem de tabulação e o navegador move o foco
 * embora, então mandar a segunda mensagem exige um clique a mais. `readOnly`
 * bloqueia a edição mas mantém o foco, que é o que o composer precisa
 * enquanto `sending` está true.
 */
export function atributosDoCampo({
  sending,
  semDestino,
}: {
  sending: boolean;
  semDestino: boolean;
}) {
  return { readOnly: sending, disabled: semDestino };
}
