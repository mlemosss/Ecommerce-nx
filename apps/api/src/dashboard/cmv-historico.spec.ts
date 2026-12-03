import { DashboardService } from './dashboard.service';

/**
 * O CMV usava o custo ATUAL da variação. Reajustar o custo de uma legging em
 * dezembro mudava o lucro de novembro, e renomear a cor ("preto" → "Preto")
 * zerava o custo de todo pedido daquela cor: o item não casava mais com
 * variação nenhuma e entrava a custo 0, inflando o lucro.
 *
 * Agora o item guarda o custo do dia da venda (`unitCost`). Item antigo, sem o
 * campo, cai no custo atual como antes.
 */
function montar(itens: Array<{ quantity: number; unitCost: number | null }>, custoAtual: number) {
  const agora = new Date();
  const pedido = {
    total: 300,
    shipping: 0,
    createdAt: agora,
    items: itens.map((i) => ({ productId: 'p1', color: 'Preto', size: 'M', ...i })),
  };
  const prisma = {
    sale: { findMany: jest.fn(async () => []) },
    expense: { findMany: jest.fn(async () => []) },
    customPayment: { findMany: jest.fn(async () => []) },
    order: {
      findMany: jest.fn(async (args?: { where?: { status?: unknown } }) =>
        args?.where?.status === 'aguardando_pagamento' ? [] : [pedido]
      ),
    },
    productVariant: {
      findMany: jest.fn(async () => [
        { productId: 'p1', color: 'Preto', size: 'M', costPrice: custoAtual, product: { costPrice: 0 } },
      ]),
    },
  };
  return new DashboardService(prisma as never);
}

describe('CMV com o custo do dia da venda', () => {
  it('usa o custo gravado no item, não o custo de hoje', async () => {
    const service = montar([{ quantity: 2, unitCost: 40 }], 55);

    const r = await service.summary();

    expect(r.grossProfit).toBe(300 - 2 * 40);
  });

  it('item antigo, sem custo gravado, usa o custo atual (como antes)', async () => {
    const service = montar([{ quantity: 2, unitCost: null }], 55);

    const r = await service.summary();

    expect(r.grossProfit).toBe(300 - 2 * 55);
  });
});
