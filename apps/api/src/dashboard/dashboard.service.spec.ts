import { DashboardService } from './dashboard.service';

/**
 * Venda com link pendente e "dinheiro prometido que ainda nao entrou", como o
 * fiado: tem que aparecer em contas abertas. Venda cancelada nao e parcela a
 * receber. Faturamento e caixa ja filtram `concluida` e nao podem mudar.
 */
function montar() {
  const vazio = jest.fn(async () => [] as unknown[]);
  const prisma = {
    sale: { findMany: vazio },
    expense: { findMany: jest.fn(async () => []) },
    customPayment: { findMany: jest.fn(async () => []) },
    order: { findMany: jest.fn(async () => []) },
    productVariant: { findMany: jest.fn(async () => []) },
  };
  return { service: new DashboardService(prisma as never), prisma };
}

function wheres(prisma: ReturnType<typeof montar>['prisma']) {
  return prisma.sale.findMany.mock.calls.map((c) => (c as unknown[])[0] as { where: unknown }).map((a) => a.where);
}

describe('DashboardService.summary — status novos de venda', () => {
  it('contas abertas incluem venda aguardando o link de pagamento', async () => {
    const t = montar();

    await t.service.summary();

    expect(wheres(t.prisma)).toContainEqual({ status: { in: ['conta_aberta', 'aguardando_pagamento'] } });
  });

  it('parceladas ignoram venda cancelada', async () => {
    const t = montar();

    await t.service.summary();

    expect(wheres(t.prisma)).toContainEqual({ installments: { gt: 1 }, status: { notIn: ['cancelada'] } });
  });

  it('faturamento e caixa continuam so com venda concluida', async () => {
    const t = montar();

    await t.service.summary();

    expect(wheres(t.prisma)).toContainEqual({ status: 'concluida' });
    expect(wheres(t.prisma)).toContainEqual({ status: 'concluida', createdAt: { gte: expect.any(Date) } });
  });
});
