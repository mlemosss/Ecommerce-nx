/**
 * Se a mala compensa: o que o lote vendeu, dividido pelas malas que saíram, e
 * o que sobra depois do frete (ida e volta).
 *
 * Com zero malas informadas a divisão não existe — devolve nulo, porque 0 diria
 * "cada mala rendeu nada", e o que há é só ausência do número.
 */
export function retornoDaMala(
  lote: { malas: number; custoPorMala: number },
  vendas: { pedidos: number; receita: number }
) {
  const custoTotal = lote.malas * lote.custoPorMala;
  return {
    custoTotal,
    pedidosPorMala: lote.malas > 0 ? vendas.pedidos / lote.malas : null,
    receitaPorMala: lote.malas > 0 ? vendas.receita / lote.malas : null,
    receitaMenosCusto: vendas.receita - custoTotal,
  };
}
