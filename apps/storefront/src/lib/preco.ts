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

/**
 * Percentual do desconto, sempre para baixo: 21,6% vira "21%".
 * Arredondar para cima anunciaria um desconto que a loja não dá.
 */
export function descontoPercentual(peca: {
  price: number;
  compareAtPrice?: number | null;
}): number | null {
  const antigo = precoAnterior(peca);
  // A folga cobre o ponto flutuante: 20% exatos não podem virar 19.
  return antigo === null ? null : Math.floor(((antigo - peca.price) * 100) / antigo + 1e-9);
}
