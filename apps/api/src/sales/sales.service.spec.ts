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

  it.each(['concluida', 'conta_aberta'] as const)(
    'venda que aguarda o link nao vai para %s na mao: o link segue vivo e o dinheiro cairia sem rastro',
    async (destino) => {
      const t = com('aguardando_pagamento');

      const erro = await t.service.updateStatus('sale-1', { status: destino }).catch((e) => e);

      expect(erro).toBeInstanceOf(BadRequestException);
      expect((erro as Error).message).toBe(
        'Esta venda espera o pagamento do link: confirme no Asaas ou cancele a venda e refaça.'
      );
      expect(t.tx.sale.updateMany).not.toHaveBeenCalled();
      expect(t.tx.productVariant.updateMany).not.toHaveBeenCalled();
      expect(t.tx.productVariant.update).not.toHaveBeenCalled();
    }
  );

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

describe('SalesService — webhook do Asaas', () => {
  const venda = (status: string, extra: Record<string, unknown> = {}) => ({
    id: 'sale-1',
    status,
    asaasPaymentId: 'pay_1',
    items: [{ productVariantId: 'v1', quantity: 2 }],
    ...extra,
  });

  describe('markPaidByAsaasPaymentId', () => {
    it('confirma a venda que aguardava e debita as pecas uma vez', async () => {
      const t = montar();
      t.prisma.sale.findFirst.mockResolvedValueOnce(venda('aguardando_pagamento'));

      await t.service.markPaidByAsaasPaymentId('pay_1');

      expect(t.tx.productVariant.updateMany).toHaveBeenCalledTimes(1);
      expect(t.tx.productVariant.updateMany).toHaveBeenCalledWith({
        where: { id: 'v1', stock: { gte: 2 } },
        data: { stock: { decrement: 2 } },
      });
    });

    it('so promove a partir de aguardando_pagamento (a trava)', async () => {
      const t = montar();
      t.prisma.sale.findFirst.mockResolvedValueOnce(venda('aguardando_pagamento'));

      await t.service.markPaidByAsaasPaymentId('pay_1');

      expect(t.tx.sale.updateMany).toHaveBeenCalledWith({
        where: { id: 'sale-1', status: 'aguardando_pagamento' },
        data: { status: 'concluida' },
      });
    });

    it('com estoque insuficiente nao recusa o pagamento: debita tudo e deixa o saldo negativo', async () => {
      const t = montar();
      t.prisma.sale.findFirst.mockResolvedValueOnce(venda('aguardando_pagamento'));
      t.tx.productVariant.updateMany.mockResolvedValueOnce({ count: 0 });
      t.tx.productVariant.findUnique.mockResolvedValueOnce({ ...VARIANTE, stock: 1 });
      const log = jest.spyOn(Logger.prototype, 'error').mockImplementation();

      await expect(t.service.markPaidByAsaasPaymentId('pay_1')).resolves.not.toBeUndefined();

      expect(t.tx.productVariant.update).toHaveBeenCalledWith({
        where: { id: 'v1' },
        data: { stock: { decrement: 2 } },
      });
      expect(log).toHaveBeenCalledWith(expect.stringContaining('VENDA ACIMA DO ESTOQUE'));
      log.mockRestore();
    });

    it('evento repetido (outro evento ja promoveu) nao debita de novo', async () => {
      const t = montar();
      t.prisma.sale.findFirst.mockResolvedValueOnce(venda('aguardando_pagamento'));
      t.tx.sale.updateMany.mockResolvedValueOnce({ count: 0 });
      t.tx.sale.findUnique.mockResolvedValueOnce({ status: 'concluida' });
      const log = jest.spyOn(Logger.prototype, 'error').mockImplementation();

      await expect(t.service.markPaidByAsaasPaymentId('pay_1')).resolves.toBeNull();

      expect(t.tx.productVariant.updateMany).not.toHaveBeenCalled();
      expect(log).not.toHaveBeenCalled();
      log.mockRestore();
    });

    it('liquidacao tardia de venda ja concluida e ignorada em silencio', async () => {
      const t = montar();
      t.prisma.sale.findFirst.mockResolvedValueOnce(venda('concluida'));
      t.tx.sale.updateMany.mockResolvedValueOnce({ count: 0 });
      t.tx.sale.findUnique.mockResolvedValueOnce({ status: 'concluida' });
      const log = jest.spyOn(Logger.prototype, 'error').mockImplementation();

      await expect(t.service.markPaidByAsaasPaymentId('pay_1')).resolves.toBeNull();

      expect(t.tx.productVariant.updateMany).not.toHaveBeenCalled();
      expect(log).not.toHaveBeenCalled();
      log.mockRestore();
    });

    it('pagamento em venda CANCELADA nao ressuscita nem debita, e vai para o log como erro', async () => {
      const t = montar();
      t.prisma.sale.findFirst.mockResolvedValueOnce(venda('cancelada'));
      t.tx.sale.updateMany.mockResolvedValueOnce({ count: 0 });
      t.tx.sale.findUnique.mockResolvedValueOnce({ status: 'cancelada' });
      const log = jest.spyOn(Logger.prototype, 'error').mockImplementation();

      await expect(t.service.markPaidByAsaasPaymentId('pay_1')).resolves.toBeNull();

      expect(t.tx.productVariant.updateMany).not.toHaveBeenCalled();
      expect(log).toHaveBeenCalledWith(expect.stringContaining('DINHEIRO EM VENDA CANCELADA'));
      log.mockRestore();
    });

    it('venda cancelada ENTRE a leitura e a promocao: decide pelo status fresco, nao pelo snapshot', async () => {
      const t = montar();
      t.prisma.sale.findFirst.mockResolvedValueOnce(venda('aguardando_pagamento'));
      t.tx.sale.updateMany.mockResolvedValueOnce({ count: 0 });
      t.tx.sale.findUnique.mockResolvedValueOnce({ status: 'cancelada' });
      const log = jest.spyOn(Logger.prototype, 'error').mockImplementation();

      await expect(t.service.markPaidByAsaasPaymentId('pay_1')).resolves.toBeNull();

      expect(t.tx.sale.findUnique).toHaveBeenCalledWith({
        where: { id: 'sale-1' },
        select: { status: true },
      });
      expect(t.tx.productVariant.updateMany).not.toHaveBeenCalled();
      expect(log).toHaveBeenCalledWith(expect.stringContaining('DINHEIRO EM VENDA CANCELADA'));
      log.mockRestore();
    });

    it('pagamento em venda em outro estado (conta_aberta) tambem grita no log e nao debita', async () => {
      const t = montar();
      t.prisma.sale.findFirst.mockResolvedValueOnce(venda('aguardando_pagamento'));
      t.tx.sale.updateMany.mockResolvedValueOnce({ count: 0 });
      t.tx.sale.findUnique.mockResolvedValueOnce({ status: 'conta_aberta' });
      const log = jest.spyOn(Logger.prototype, 'error').mockImplementation();

      await expect(t.service.markPaidByAsaasPaymentId('pay_1')).resolves.toBeNull();

      expect(t.tx.productVariant.updateMany).not.toHaveBeenCalled();
      expect(log).toHaveBeenCalledWith(expect.stringContaining('PAGAMENTO EM VENDA'));
      expect(log).toHaveBeenCalledWith(expect.stringContaining('conta_aberta'));
      log.mockRestore();
    });

    it('venda que sumiu entre a leitura e a promocao grita no log e nao debita', async () => {
      const t = montar();
      t.prisma.sale.findFirst.mockResolvedValueOnce(venda('aguardando_pagamento'));
      t.tx.sale.updateMany.mockResolvedValueOnce({ count: 0 });
      t.tx.sale.findUnique.mockResolvedValueOnce(null);
      const log = jest.spyOn(Logger.prototype, 'error').mockImplementation();

      await expect(t.service.markPaidByAsaasPaymentId('pay_1')).resolves.toBeNull();

      expect(t.tx.productVariant.updateMany).not.toHaveBeenCalled();
      expect(log).toHaveBeenCalledWith(expect.stringContaining('não existe mais'));
      log.mockRestore();
    });

    it('acha a venda pelo externalReference quando o vinculo nao foi gravado', async () => {
      const t = montar();
      t.prisma.sale.findFirst.mockResolvedValueOnce(null);
      t.prisma.sale.findUnique.mockResolvedValueOnce(venda('aguardando_pagamento', { asaasPaymentId: null }));

      await t.service.markPaidByAsaasPaymentId('pay_9', 'sale:sale-1');

      expect(t.prisma.sale.findUnique).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: 'sale-1' } })
      );
      // Grava o vinculo que faltava.
      expect(t.tx.sale.updateMany).toHaveBeenCalledWith({
        where: { id: 'sale-1', status: 'aguardando_pagamento' },
        data: { status: 'concluida', asaasPaymentId: 'pay_9' },
      });
    });

    it('referencia de pedido (sem prefixo) nao e procurada como venda', async () => {
      const t = montar();
      const log = jest.spyOn(Logger.prototype, 'error').mockImplementation();

      await expect(t.service.markPaidByAsaasPaymentId('pay_9', 'cmpedido1')).resolves.toBeNull();

      expect(t.prisma.sale.findUnique).not.toHaveBeenCalled();
      log.mockRestore();
    });

    it('pagamento sem venda correspondente grita no log e devolve null', async () => {
      const t = montar();
      const log = jest.spyOn(Logger.prototype, 'error').mockImplementation();

      await expect(t.service.markPaidByAsaasPaymentId('pay_x')).resolves.toBeNull();

      expect(log).toHaveBeenCalledWith(expect.stringContaining('nenhuma venda'));
      log.mockRestore();
    });
  });

  describe('markCancelledByAsaasPaymentId', () => {
    it('cancela quem ainda aguardava e nao mexe no estoque (nunca saiu)', async () => {
      const t = montar();
      t.prisma.sale.findFirst.mockResolvedValueOnce(venda('aguardando_pagamento'));

      await expect(t.service.markCancelledByAsaasPaymentId('pay_1')).resolves.toBe(true);

      expect(t.prisma.sale.updateMany).toHaveBeenCalledWith({
        where: { id: 'sale-1', status: 'aguardando_pagamento' },
        data: { status: 'cancelada' },
      });
      expect(t.tx.productVariant.update).not.toHaveBeenCalled();
    });

    it.each(['concluida', 'conta_aberta'])(
      'estorno em venda %s: nao desfaz e grita no log de erro (o dinheiro saiu, gente precisa olhar)',
      async (status) => {
        const t = montar();
        t.prisma.sale.findFirst.mockResolvedValueOnce(venda(status));
        const erro = jest.spyOn(Logger.prototype, 'error').mockImplementation();
        const aviso = jest.spyOn(Logger.prototype, 'warn').mockImplementation();

        await expect(t.service.markCancelledByAsaasPaymentId('pay_1')).resolves.toBe(false);

        expect(t.prisma.sale.updateMany).not.toHaveBeenCalled();
        expect(erro).toHaveBeenCalledWith(expect.stringContaining('sale-1'));
        expect(erro).toHaveBeenCalledWith(expect.stringMatching(/faturamento|dinheiro/i));
        expect(aviso).not.toHaveBeenCalled();
        erro.mockRestore();
        aviso.mockRestore();
      }
    );

    it('venda ja cancelada: so um aviso, nada a fazer e a linha fica intacta', async () => {
      const t = montar();
      t.prisma.sale.findFirst.mockResolvedValueOnce(venda('cancelada'));
      const erro = jest.spyOn(Logger.prototype, 'error').mockImplementation();
      const aviso = jest.spyOn(Logger.prototype, 'warn').mockImplementation();

      await expect(t.service.markCancelledByAsaasPaymentId('pay_1')).resolves.toBe(false);

      expect(t.prisma.sale.updateMany).not.toHaveBeenCalled();
      expect(erro).not.toHaveBeenCalled();
      expect(aviso).toHaveBeenCalledWith(expect.stringMatching(/já está cancelada/));
      expect(aviso).not.toHaveBeenCalledWith(expect.stringContaining('decisão sua'));
      erro.mockRestore();
      aviso.mockRestore();
    });
  });

  describe('existsByAsaasPaymentId', () => {
    it('diz se ha venda com esta cobranca', async () => {
      const t = montar();
      t.prisma.sale.count.mockResolvedValueOnce(1);

      await expect(t.service.existsByAsaasPaymentId('pay_1')).resolves.toBe(true);
      expect(t.prisma.sale.count).toHaveBeenCalledWith({ where: { asaasPaymentId: 'pay_1' } });
      await expect(t.service.existsByAsaasPaymentId('pay_2')).resolves.toBe(false);
    });
  });
});

describe('SalesService.findAll', () => {
  function chamada(t: ReturnType<typeof montar>) {
    return t.prisma.sale.findMany.mock.calls[0][0] as unknown as Record<string, unknown>;
  }

  it('sem filtros devolve tudo, mais recentes primeiro', async () => {
    const t = montar();

    await t.service.findAll();

    expect(chamada(t)).toMatchObject({ where: {}, orderBy: { createdAt: 'desc' } });
    expect(chamada(t)).not.toHaveProperty('take');
  });

  it('filtra por uma lista de status', async () => {
    const t = montar();

    await t.service.findAll({ status: 'aguardando_pagamento,conta_aberta' });

    expect(chamada(t).where).toEqual({ status: { in: ['aguardando_pagamento', 'conta_aberta'] } });
  });

  it('status so com lixo nao vira "sem filtro": devolve nada', async () => {
    const t = montar();

    await t.service.findAll({ status: 'xpto' });

    expect(chamada(t).where).toEqual({ status: { in: [] } });
  });

  it('busca pelo nome digitado ou pelo nome do cliente cadastrado, sem diferenciar maiuscula', async () => {
    const t = montar();

    await t.service.findAll({ q: ' maria ' });

    expect(chamada(t).where).toEqual({
      OR: [
        { customerName: { contains: 'maria', mode: 'insensitive' } },
        { customer: { name: { contains: 'maria', mode: 'insensitive' } } },
      ],
    });
  });

  it('respeita o limite', async () => {
    const t = montar();

    await t.service.findAll({ limit: 50 });

    expect(chamada(t)).toMatchObject({ take: 50 });
  });
});
