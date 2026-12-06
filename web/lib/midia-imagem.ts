/** Legenda da mídia, ou uma descrição identificando o tipo e o remetente. */
export function descricaoImagem(tipo: 'image' | 'sticker', legenda: string, remetente: string): string {
  return legenda.trim() || `${tipo === 'sticker' ? 'Figurinha' : 'Imagem'} de ${remetente}`;
}
