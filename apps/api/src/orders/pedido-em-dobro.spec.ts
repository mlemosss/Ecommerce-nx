import { OrdersService } from './orders.service';

const CHAVE = '3f1c2b9e-7a44-4c1e-9d0a-1b2c3d4e5f60';

const dto = (extra: Record<string, unknown> = {}) => ({
  checkoutKey: CHAVE,
  customerName: 'Cliente Teste',
  customerEmail: 'teste@example.com',
  customerPhone: '11999999999',
  customerDocument: '52998224725',
  zipCode: '01001000',
  city: 'São Paulo',
  paymentMethod: 'pix',
  subtotal: 150,
  discount: 0,
  items: [],
  ...extra,
});

function montar(existente: Record<string, unknown> | null) {
  const novo = {
    id: 'ped-2',
    orderNumber: 'NE200002',
    status: 'aguardando_pagamento',
    total: 150,
    items: [],
  };
  const orderDb = {
    findUnique: jest.fn(async () => existente),
    create: jest.fn(async (_args: { data: Record<string, unknown> }) => novo),
    update: jest.fn(async () => novo),
    updateMany: jest.fn(async () => ({ count: 1 })),
  };
  const prisma = {
    order: orderDb,
    customer: {
      findUnique: jest.fn(async () => null),
      create: jest.fn(async () => ({ id: 'cli-1' })),
    },
    $transaction: jest.fn(async (fn: (t: unknown) => unknown) => fn({ order: orderDb })),
  };
  const asaas = {
    isConfigured: jest.fn(() => true),
    createCustomer: jest.fn(async () => ({ id: 'cus_1' })),
    createPayment: jest.fn(async () => ({ id: 'pay_2', status: 'PENDING', invoiceUrl: 'u2' })),
    getPixQrCode: jest.fn(async () => ({ encodedImage: 'img', payload: 'copia' })),
  };
  const emailService = {
    sendOrderAwaitingPayment: jest.fn(async () => undefined),
    sendOrderConfirmed: jest.fn(async () => undefined),
  };
  const service = new OrdersService(
    prisma as never,
    asaas as never,
    {} as never,
    { get: jest.fn(async () => null) } as never,
    {} as never,
    emailService as never,
    { markRecovered: jest.fn(async () => undefined) } as never,
    {} as never,
    {
      avaliar: jest.fn(async () => ({
        tentativaId: null,
        identidade: {},
        motivos: [],
      })),
      registrarResultado: jest.fn(),
    } as never,
    { exigir: jest.fn(async () => undefined) } as never
  );
  service['priceItems'] = jest.fn(async () => []) as never;
  service['resolveShipping'] = jest.fn(async () => 0) as never;

  return { service, prisma, orderDb, asaas, emailService };
}

const pedido = (extra: Record<string, unknown> = {}) => ({
  id: 'ped-1',
  orderNumber: 'NE100001',
  status: 'aguardando_pagamento',
  paymentMethod: 'pix',
  total: 150,
  asaasPaymentId: 'pay_1',
  asaasInvoiceUrl: 'https://fatura/1',
  createdAt: new Date(Date.now() - 10 * 60 * 1000),
  items: [],
  ...extra,
});

describe('a mesma compra enviada duas vezes', () => {
  it('pedido já pago volta como pago, sem novo pedido nem cobrança', async () => {
    const t = montar(pedido({ status: 'pago', paymentMethod: 'cartao' }));

    const r = await t.service.create(dto({ paymentMethod: 'cartao' }) as never);

    expect(r.order.orderNumber).toBe('NE100001');
    expect(r.paid).toBe(true);
    expect(t.orderDb.create).not.toHaveBeenCalled();
    expect(t.asaas.createPayment).not.toHaveBeenCalled();
    expect(t.emailService.sendOrderConfirmed).not.toHaveBeenCalled();
  });

  it('Pix em aberto devolve o mesmo QR Code', async () => {
    const t = montar(pedido());

    const r = await t.service.create(dto() as never);

    expect(r.paymentUrl).toBe('https://fatura/1');
    expect(r.pix).toEqual({ encodedImage: 'img', payload: 'copia' });
    expect(t.asaas.getPixQrCode).toHaveBeenCalledWith('pay_1');
    expect(t.asaas.createPayment).not.toHaveBeenCalled();
  });

  it('cartão ainda sem confirmação pede para não pagar de novo, sem link', async () => {
    const t = montar(pedido({ paymentMethod: 'cartao' }));

    const r = await t.service.create(dto({ paymentMethod: 'cartao' }) as never);

    expect(r.paid).toBe(false);
    expect(r.paymentUrl).toBeNull();
    expect(r.paymentWarning).toMatch(/Não tente pagar de novo/);
    expect(t.asaas.createPayment).not.toHaveBeenCalled();
  });

  it('enquanto o primeiro envio ainda está cobrando, o segundo espera', async () => {
    const t = montar(pedido({ asaasPaymentId: null, createdAt: new Date() }));

    await expect(t.service.create(dto() as never)).rejects.toThrow(/já está sendo processado/);
    expect(t.asaas.createPayment).not.toHaveBeenCalled();
  });

  it('dois envios ao mesmo tempo: quem perde a gravação não cobra', async () => {
    const t = montar(null);
    t.orderDb.create.mockRejectedValue(
      Object.assign(new Error('unique'), { code: 'P2002', meta: { target: ['checkoutKey'] } })
    );

    await expect(t.service.create(dto() as never)).rejects.toThrow(/já está sendo processado/);
    expect(t.asaas.createPayment).not.toHaveBeenCalled();
  });

  it('pedido cancelado (cartão recusado) libera a chave para uma nova tentativa', async () => {
    const t = montar(pedido({ status: 'cancelado' }));

    const r = await t.service.create(dto() as never);

    expect(t.orderDb.updateMany).toHaveBeenCalledWith({
      where: { id: 'ped-1', status: 'cancelado' },
      data: { checkoutKey: null },
    });
    expect(r.order.orderNumber).toBe('NE200002');
    expect(t.asaas.createPayment).toHaveBeenCalledTimes(1);
  });

  it('compra nova grava a chave no pedido', async () => {
    const t = montar(null);

    await t.service.create(dto() as never);

    expect(t.orderDb.create.mock.calls[0][0].data.checkoutKey).toBe(CHAVE);
  });
});
