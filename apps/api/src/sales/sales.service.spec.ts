import { BadRequestException, ConflictException, Logger, NotFoundException } from '@nestjs/common';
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

describe('SalesService.create — link de cartao', () => {
  const LINK = {
    paymentMethod: 'cartao' as const,
    paymentLink: true,
    customerName: 'Maria Souza',
    customerDocument: '123.456.789-09',
    items: [ITEM],
  };

  it('grava a venda aguardando pagamento, devolve o link e NAO debita estoque', async () => {
    const t = montar();

    const venda = await t.service.create(LINK);

    expect(t.tx.sale.create.mock.calls[0][0].data).toMatchObject({
      status: 'aguardando_pagamento',
      customerName: 'Maria Souza',
    });
    expect(venda).toMatchObject({
      asaasInvoiceUrl: 'https://asaas.test/i/pay_1',
      asaasPaymentId: 'pay_1',
    });
    expect(t.tx.productVariant.updateMany).not.toHaveBeenCalled();
    expect(t.tx.productVariant.update).not.toHaveBeenCalled();
  });

  it('guarda so os digitos do CPF na venda', async () => {
    const t = montar();

    await t.service.create(LINK);

    expect(t.tx.sale.create.mock.calls[0][0].data.customerDocument).toBe('12345678909');
  });

  it('o cliente do Asaas leva so nome e CPF (a venda de balcao nao tem e-mail nem telefone)', async () => {
    const t = montar();

    await t.service.create(LINK);

    expect(t.asaas.createCustomer).toHaveBeenCalledWith({ name: 'Maria Souza', cpfCnpj: '12345678909' });
  });

  it('a cobranca e de cartao SEM dados de cartao, com a referencia da venda e valor do servidor', async () => {
    const t = montar();

    await t.service.create(LINK);

    const payload = (t.asaas.createPayment.mock.calls[0] as unknown[])[0] as Record<string, unknown>;
    expect(payload).toMatchObject({
      customer: 'cus_1',
      billingType: 'CREDIT_CARD',
      value: 200,
      externalReference: 'sale:sale-1',
    });
    expect(payload).not.toHaveProperty('creditCard');
    expect(payload).not.toHaveProperty('installmentCount');
    expect(payload.dueDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('parcelado manda installmentCount e totalValue', async () => {
    const t = montar();

    await t.service.create({ ...LINK, installments: 3 });

    expect((t.asaas.createPayment.mock.calls[0] as unknown[])[0]).toMatchObject({
      installmentCount: 3,
      totalValue: 200,
    });
  });

  it('sem CPF recusa antes de tocar no banco ou no Asaas', async () => {
    const t = montar();

    await expect(t.service.create({ ...LINK, customerDocument: undefined })).rejects.toThrow(/CPF/);
    expect(t.prisma.$transaction).not.toHaveBeenCalled();
    expect(t.asaas.createCustomer).not.toHaveBeenCalled();
  });

  it('Asaas nao configurado recusa antes de criar a venda', async () => {
    const t = montar({ asaasConfigurado: false });

    await expect(t.service.create(LINK)).rejects.toThrow(/Asaas/);
    expect(t.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('estoque insuficiente na hora de gerar o link recusa (sem reservar)', async () => {
    const t = montar();
    t.tx.productVariant.findUnique.mockResolvedValueOnce({ ...VARIANTE, stock: 1 });

    await expect(t.service.create(LINK)).rejects.toThrow(/Estoque insuficiente para Top Alpha/);
    expect(t.asaas.createCustomer).not.toHaveBeenCalled();
  });

  it('falha no Asaas cancela a venda e nao mexe no estoque', async () => {
    const t = montar();
    t.asaas.createCustomer.mockRejectedValueOnce(new Error('CPF inválido'));

    await expect(t.service.create(LINK)).rejects.toThrow(/Não foi possível gerar o link.*CPF inválido/);

    expect(t.prisma.sale.updateMany).toHaveBeenCalledWith({
      where: { id: 'sale-1', status: 'aguardando_pagamento' },
      data: { status: 'cancelada' },
    });
    expect(t.tx.productVariant.updateMany).not.toHaveBeenCalled();
  });

  it('Asaas que responde sem link tambem cancela', async () => {
    const t = montar();
    t.asaas.createPayment.mockResolvedValueOnce({
      id: 'pay_1',
      status: 'PENDING',
      invoiceUrl: undefined,
    } as never);

    await expect(t.service.create(LINK)).rejects.toThrow(/não devolveu o link/);
    expect(t.prisma.sale.updateMany).toHaveBeenCalled();
  });
  describe('cobranca criada no Asaas mas a gravacao do link falha', () => {
    let logError: jest.SpyInstance;
    beforeEach(() => {
      logError = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    });
    afterEach(() => logError.mockRestore());

    const CANCELAMENTO = {
      where: { id: 'sale-1', status: 'aguardando_pagamento' },
      data: { status: 'cancelada' },
    };

    it('cancela a venda e registra no log o id da cobranca que ficou viva no Asaas', async () => {
      const t = montar();
      t.prisma.sale.update.mockRejectedValueOnce(new Error('banco fora'));

      await expect(t.service.create(LINK)).rejects.toThrow(/Não foi possível gerar o link.*banco fora/);

      expect(t.prisma.sale.updateMany).toHaveBeenCalledWith(CANCELAMENTO);
      expect(logError).toHaveBeenCalledWith(expect.stringContaining('pay_1'));
    });

    it('se ate o cancelamento falhar, o log com a cobranca sai e o erro continua o mesmo', async () => {
      const t = montar();
      t.prisma.sale.update.mockRejectedValueOnce(new Error('banco fora'));
      t.prisma.sale.updateMany.mockRejectedValueOnce(new Error('banco continua fora'));

      const erro = await t.service.create(LINK).catch((e: unknown) => e);

      expect(erro).toBeInstanceOf(BadRequestException);
      expect((erro as Error).message).toMatch(/Não foi possível gerar o link.*banco fora/);
      expect(logError).toHaveBeenCalledWith(expect.stringContaining('pay_1'));
    });
  });
});

describe('SalesService.updateStatus', () => {
  const ITENS = [{ productVariantId: 'v1', quantity: 2 }];

  /** Venda no status `atual`; a segunda leitura (resposta final) devolve qualquer coisa. */
  function com(atual: string) {
    const t = montar();
    t.tx.sale.findUnique.mockResolvedValueOnce({ id: 'sale-1', status: atual, items: ITENS });
    t.tx.sale.findUnique.mockResolvedValueOnce({ id: 'sale-1', status: 'depois' });
    return t;
  }

  it('cancelar venda concluida devolve as pecas ao estoque', async () => {
    const t = com('concluida');

    await t.service.updateStatus('sale-1', { status: 'cancelada' });

    expect(t.tx.productVariant.update).toHaveBeenCalledWith({
      where: { id: 'v1' },
      data: { stock: { increment: 2 } },
    });
  });

  it('cancelar fiado tambem devolve (a peca tinha saido)', async () => {
    const t = com('conta_aberta');

    await t.service.updateStatus('sale-1', { status: 'cancelada' });

    expect(t.tx.productVariant.update).toHaveBeenCalledTimes(1);
  });

  it('cancelar venda que aguarda o link NAO mexe no estoque (nunca saiu)', async () => {
    const t = com('aguardando_pagamento');

    await t.service.updateStatus('sale-1', { status: 'cancelada' });

    expect(t.tx.productVariant.update).not.toHaveBeenCalled();
    expect(t.tx.productVariant.updateMany).not.toHaveBeenCalled();
  });

  it('quitar o fiado nao mexe no estoque', async () => {
    const t = com('conta_aberta');

    await t.service.updateStatus('sale-1', { status: 'concluida' });

    expect(t.tx.productVariant.update).not.toHaveBeenCalled();
    expect(t.tx.productVariant.updateMany).not.toHaveBeenCalled();
  });

  it('reabrir venda cancelada debita de novo, recusando se faltar', async () => {
    const t = com('cancelada');

    await t.service.updateStatus('sale-1', { status: 'concluida' });

    expect(t.tx.productVariant.updateMany).toHaveBeenCalledWith({
      where: { id: 'v1', stock: { gte: 2 } },
      data: { stock: { decrement: 2 } },
    });
  });

  it('a troca de status so vale se a venda ainda estiver no status que lemos', async () => {
    const t = com('concluida');

    await t.service.updateStatus('sale-1', { status: 'cancelada' });

    expect(t.tx.sale.updateMany).toHaveBeenCalledWith({
      where: { id: 'sale-1', status: 'concluida' },
      data: { status: 'cancelada' },
    });
  });

  it('venda que mudou no meio do caminho nao devolve estoque duas vezes', async () => {
    const t = com('concluida');
    t.tx.sale.updateMany.mockResolvedValueOnce({ count: 0 });

    await expect(t.service.updateStatus('sale-1', { status: 'cancelada' })).rejects.toThrow(
      ConflictException
    );
    expect(t.tx.productVariant.update).not.toHaveBeenCalled();
  });

  it('mesmo status e um no-op: nenhuma escrita', async () => {
    const t = com('cancelada');

    await t.service.updateStatus('sale-1', { status: 'cancelada' });

    expect(t.tx.sale.updateMany).not.toHaveBeenCalled();
    expect(t.tx.productVariant.update).not.toHaveBeenCalled();
  });

  it('venda inexistente', async () => {
    const t = montar();

    await expect(t.service.updateStatus('nada', { status: 'cancelada' })).rejects.toThrow(
      NotFoundException
    );
  });
});
