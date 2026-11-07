import { BadRequestException } from '@nestjs/common';
import { SalesService } from './sales.service';

const VARIANTE = {
  id: 'v1',
  stock: 5,
  price: null,
  color: 'Preto',
  size: 'M',
  product: { name: 'Top Alpha', price: 100 },
};

/** Mocks compartilhados por todos os describes deste arquivo. */
function montar(opcoes: { asaasConfigurado?: boolean } = {}) {
  const tx = {
    productVariant: {
      findUnique: jest.fn(async () => VARIANTE as unknown),
      updateMany: jest.fn(async () => ({ count: 1 })),
      update: jest.fn(async () => ({})),
    },
    sale: {
      create: jest.fn(async ({ data }: { data: Record<string, unknown> & { items: { create: unknown[] } } }) => ({
        id: 'sale-1',
        createdAt: new Date(),
        ...data,
        items: data.items.create,
      })),
      findUnique: jest.fn(async () => null as unknown),
      updateMany: jest.fn(async () => ({ count: 1 })),
    },
  };
  const prisma = {
    $transaction: jest.fn(async (fn: (t: unknown) => unknown) => fn(tx)),
    sale: {
      update: jest.fn(async ({ data }: { data: Record<string, unknown> }) => ({ id: 'sale-1', ...data })),
      updateMany: jest.fn(async () => ({ count: 1 })),
      findFirst: jest.fn(async () => null as unknown),
      findUnique: jest.fn(async () => null as unknown),
      findMany: jest.fn(async () => [] as unknown[]),
      count: jest.fn(async () => 0),
    },
  };
  const asaas = {
    isConfigured: jest.fn(() => opcoes.asaasConfigurado ?? true),
    createCustomer: jest.fn(async () => ({ id: 'cus_1' })),
    createPayment: jest.fn(async () => ({
      id: 'pay_1',
      status: 'PENDING',
      invoiceUrl: 'https://asaas.test/i/pay_1',
    })),
  };
  const service = new SalesService(prisma as never, asaas as never);
  return { service, prisma, tx, asaas };
}

const ITEM = { productVariantId: 'v1', quantity: 2 };

describe('SalesService.create — "OK, pago"', () => {
  it('fecha como concluida e debita o estoque de forma atomica', async () => {
    const t = montar();

    const venda = await t.service.create({ paymentMethod: 'pix', items: [ITEM] });

    expect(venda).toMatchObject({ status: 'concluida', total: 200 });
    expect(t.tx.productVariant.updateMany).toHaveBeenCalledWith({
      where: { id: 'v1', stock: { gte: 2 } },
      data: { stock: { decrement: 2 } },
    });
  });

  it('o preco vem do servidor: variacao com preco proprio vale mais que o do produto', async () => {
    const t = montar();
    t.tx.productVariant.findUnique.mockResolvedValue({ ...VARIANTE, price: 159.9 });

    const venda = await t.service.create({
      paymentMethod: 'pix',
      items: [{ productVariantId: 'v1', quantity: 3 }],
    });

    expect(venda.total).toBe(479.7);
  });

  it('guarda o nome digitado sem exigir cadastro de cliente', async () => {
    const t = montar();

    await t.service.create({ paymentMethod: 'dinheiro', customerName: '  Maria Souza ', items: [ITEM] });

    const dados = t.tx.sale.create.mock.calls[0][0].data;
    expect(dados.customerName).toBe('Maria Souza');
    expect(dados.customerId).toBeUndefined();
    expect(dados.customerDocument).toBeNull();
  });

  it('sem nome nenhum tambem fecha (consumidor nao identificado)', async () => {
    const t = montar();

    await expect(t.service.create({ paymentMethod: 'pix', items: [ITEM] })).resolves.toMatchObject({
      status: 'concluida',
    });
  });

  it('conta em aberto sem cliente e recusada antes de tocar no banco', async () => {
    const t = montar();

    await expect(
      t.service.create({ paymentMethod: 'pix', status: 'conta_aberta', items: [ITEM] })
    ).rejects.toThrow(/Selecione um cliente/);
    expect(t.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('fiado tambem debita (a peca ja saiu)', async () => {
    const t = montar();

    await t.service.create({ paymentMethod: 'pix', status: 'conta_aberta', customerId: 'c1', items: [ITEM] });

    expect(t.tx.productVariant.updateMany).toHaveBeenCalledTimes(1);
  });

  it('estoque insuficiente recusa e nao grava a venda', async () => {
    const t = montar();
    t.tx.productVariant.updateMany.mockResolvedValueOnce({ count: 0 });

    await expect(t.service.create({ paymentMethod: 'pix', items: [ITEM] })).rejects.toThrow(
      /Estoque insuficiente para Top Alpha/
    );
    expect(t.tx.sale.create).not.toHaveBeenCalled();
  });

  it('variacao inexistente e recusada', async () => {
    const t = montar();
    t.tx.productVariant.findUnique.mockResolvedValueOnce(null);

    await expect(t.service.create({ paymentMethod: 'pix', items: [ITEM] })).rejects.toThrow(
      BadRequestException
    );
  });
});
