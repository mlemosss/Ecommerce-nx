import { retornoDaMala } from './mala-retorno';

describe('retornoDaMala', () => {
  it('pedidos e receita por mala, e o que sobra depois do frete', () => {
    expect(
      retornoDaMala({ malas: 10, custoPorMala: 40 }, { pedidos: 4, receita: 1000 })
    ).toEqual({
      custoTotal: 400,
      pedidosPorMala: 0.4,
      receitaPorMala: 100,
      receitaMenosCusto: 600,
    });
  });

  it('sem nenhuma mala informada não há divisão: nulo, e não zero', () => {
    const r = retornoDaMala({ malas: 0, custoPorMala: 40 }, { pedidos: 2, receita: 300 });

    expect(r.pedidosPorMala).toBeNull();
    expect(r.receitaPorMala).toBeNull();
    expect(r.receitaMenosCusto).toBe(300);
  });

  it('frete maior que a receita dá resultado negativo', () => {
    expect(
      retornoDaMala({ malas: 5, custoPorMala: 50 }, { pedidos: 0, receita: 0 }).receitaMenosCusto
    ).toBe(-250);
  });
});
