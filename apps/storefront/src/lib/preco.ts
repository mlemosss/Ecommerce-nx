/**
 * O preço "de" que aparece riscado, ou `null` quando não há desconto.
 *
 * O cadastro grava 0 em peça sem preço antigo, e `{0 && <span />}` no JSX
 * imprime um "0" solto ao lado do preço.
 */
export function precoAnterior(peca: {
  price: number;
  compareAtPrice?: number | null;
}): number | null {
  const antigo = peca.compareAtPrice;
  return antigo && antigo > peca.price ? antigo : null;
}
