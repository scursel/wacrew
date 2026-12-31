/**
 * Identidade imutável da conta para as chaves do navegador. A versão da conta
 * (relógio na criação, nunca repetido — ver versaoInicial em equipe/admin.ts)
 * impede que um login apagado e recriado recupere rascunhos e falhas do anterior.
 */
export function identidadeConta(eu: string, donoLogin?: string | null, versao?: number | null): string {
  if (eu === '@dono') return `@dono:${donoLogin ?? ''}`;
  return versao != null ? `${eu}@${versao}` : eu;
}
