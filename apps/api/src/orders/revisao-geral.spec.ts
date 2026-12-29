import { AsaasRecusou } from '../asaas/asaas.service';
import { OrdersService } from './orders.service';
import { vencimentoDaCobranca } from './vencimento';

const PEDIDO = {
  id: 'ped-1',
  orderNumber: 'NE100001',
  createdAt: new Date('2026-09-01T12:00:00.000Z'),
  status: 'aguardando_pagamento',
  couponCode: null,
  asaasPaymentId: 'pay_1',
  customerName: 'Cliente Teste',
  customerEmail: 'teste@example.com',
  total: 150,
  items: [],
};

function montar(
  opcoes: {
    status?: string;
    cobrancas?: { id: string; status: string; installment?: string; deleted?: boolean }[];
    apagarFalha?: boolean;
    criarCobranca?: () => Promise<unknown>;
    consultaFalha?: boolean;
  } = {}
) {
  const order = { ...PEDIDO, status: opcoes.status ?? PEDIDO.status };
  const orderDb = {
    findUnique: jest.fn(async () => order),
    findUniqueOrThrow: jest.fn(async () => order),
    findFirst: jest.fn(async () => order),
    updateMany: jest.fn(async () => ({ count: 1 })),
    update: jest.fn(async () => order),
    create: jest.fn(async () => ({ ...order, asaasPaymentId: null })),
    delete: jest.fn(async () => order),
  };
  const tx = {
    order: orderDb,
    orderItem: { deleteMany: jest.fn(async () => ({})) },
  };
  const prisma = {
    order: orderDb,
    customer: {
      findUnique: jest.fn(async () => null),
      create: jest.fn(async () => ({ id: 'cli-1' })),
    },
    $transaction: jest.fn(async (fn: (t: unknown) => unknown) => fn(tx)),
  };
  const asaas = {
    isConfigured: jest.fn(() => true),
    createCustomer: jest.fn(async () => ({ id: 'cus_1' })),
    createPayment: jest.fn(opcoes.criarCobranca ?? (async () => ({ id: 'pay_1' }))),
    listPaymentsByExternalReference: jest.fn(async () => {
      if (opcoes.consultaFalha) throw new Error('rede');
      return { data: opcoes.cobrancas ?? [] };
    }),
    deletePayment: jest.fn(async () => {
      if (opcoes.apagarFalha) throw new Error('rede');
    }),
    deleteInstallment: jest.fn(async () => undefined),
  };
  const coupons = { validate: jest.fn() };
  const settings = { get: jest.fn(async () => ({ progressiveDiscount: null })) };
  const emailService = {
    sendMoneyAlert: jest.fn(async () => undefined),
    sendOrderAwaitingPayment: jest.fn(async () => undefined),
    sendOrderShipped: jest.fn(async () => undefined),
  };
  const abandonedCart = { markRecovered: jest.fn(async () => undefined) };

  const service = new OrdersService(
    prisma as never,
    asaas as never,
    coupons as never,
    settings as never,
    {} as never,
    emailService as never,
    abandonedCart as never,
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
  jest.spyOn(service['logger'], 'error').mockImplementation(() => undefined);
  jest.spyOn(service['logger'], 'warn').mockImplementation(() => undefined);

  return { service, prisma, orderDb, asaas, coupons, settings, emailService };
}

describe('cancelar ou apagar o pedido derruba a cobrança no Asaas', () => {
  const pendente = [{ id: 'pay_1', status: 'PENDING' }];

  it('cancelar um pedido não pago apaga a cobrança e desfaz o vínculo', async () => {
    const t = montar({ cobrancas: pendente });

    await t.service.updateStatus('ped-1', { status: 'cancelado' } as never);

    expect(t.asaas.deletePayment).toHaveBeenCalledWith('pay_1');
    expect(t.orderDb.updateMany).toHaveBeenCalledWith({
      where: { id: 'ped-1', status: 'cancelado' },
      data: { asaasPaymentId: null, asaasInvoiceUrl: null },
    });
  });

  it('parcelamento é apagado inteiro, uma vez só', async () => {
    const t = montar({
      cobrancas: [
        { id: 'pay_1', status: 'PENDING', installment: 'ins_1' },
        { id: 'pay_2', status: 'PENDING', installment: 'ins_1' },
      ],
    });

    await t.service.updateStatus('ped-1', { status: 'cancelado' } as never);

    expect(t.asaas.deleteInstallment).toHaveBeenCalledTimes(1);
    expect(t.asaas.deletePayment).not.toHaveBeenCalled();
  });

  it('apagar o pedido também derruba a cobrança, mesmo vencida', async () => {
    const t = montar({ status: 'cancelado', cobrancas: [{ id: 'pay_1', status: 'OVERDUE' }] });

    await t.service.remove('ped-1');

    expect(t.asaas.deletePayment).toHaveBeenCalledWith('pay_1');
  });

  it('cancelar pedido PAGO sem estornar não toca na cobrança', async () => {
    const t = montar({ status: 'pago', cobrancas: [{ id: 'pay_1', status: 'RECEIVED' }] });
    t.service['syncStock'] = jest.fn(async () => undefined) as never;

    await t.service.updateStatus('ped-1', { status: 'cancelado' } as never);

    expect(t.asaas.deletePayment).not.toHaveBeenCalled();
  });

  it('se o Asaas falhar, o cancelamento vale e a equipe é avisada', async () => {
    const t = montar({ cobrancas: pendente, apagarFalha: true });

    await expect(
      t.service.updateStatus('ped-1', { status: 'cancelado' } as never)
    ).resolves.toBeDefined();

    expect(t.emailService.sendMoneyAlert).toHaveBeenCalledTimes(1);
  });
});

describe('cupom recusado não é ignorado calado', () => {
  const desconto = (t: ReturnType<typeof montar>, codigo: string) =>
    t.service['resolveDiscount'](codigo, 200, [{ quantity: 2 }], '52998224725');

  it('recusa o pedido com o motivo do cupom', async () => {
    const t = montar();
    t.coupons.validate.mockResolvedValue({ valid: false, message: 'Este cupom expirou.' });

    await expect(desconto(t, 'VELHO')).rejects.toThrow('Este cupom expirou.');
  });

  it('segue sem erro quando o desconto por quantidade já é o que vale', async () => {
    const t = montar();
    t.settings.get.mockResolvedValue({
      progressiveDiscount: JSON.stringify([{ minItems: 2, percent: 10 }]),
    });
    t.coupons.validate.mockResolvedValue({ valid: false, message: 'Este cupom expirou.' });

    await expect(desconto(t, 'VELHO')).resolves.toEqual({ discount: 20, appliedCoupon: null });
  });
});

describe('desconto menor que o mostrado na tela', () => {
  it('cupom válido que rende menos do que a cliente viu não cobra calado', async () => {
    const t = montar();
    t.coupons.validate.mockResolvedValue({ valid: true, code: 'DEZ', discountAmount: 10 });

    await expect(
      t.service['resolveDiscount']('DEZ', 100, [{ quantity: 1 }], '52998224725', 30)
    ).rejects.toThrow(/desconto mudou/);
  });
});

describe('preço que baixou depois de a tela carregar', () => {
  it('não recusa o pedido: o total ficou menor que o mostrado', async () => {
    const t = montar();
    t.coupons.validate.mockResolvedValue({ valid: true, code: 'DEZ', discountAmount: 9 });
    t.service['priceItems'] = jest.fn(async () => [{ quantity: 1, unitPrice: 90 }]) as never;
    t.service['resolveShipping'] = jest.fn(async () => 0) as never;
    t.asaas.isConfigured.mockReturnValue(false);

    await expect(
      t.service.create({
        customerEmail: 'teste@example.com',
        customerPhone: '11999999999',
        customerDocument: '52998224725',
        paymentMethod: 'pix',
        couponCode: 'DEZ',
        subtotal: 100,
        discount: 10,
        items: [],
      } as never)
    ).resolves.toBeDefined();
  });
});

describe('cartão sem resposta do Asaas', () => {
  const dto = {
    customerName: 'Cliente Teste',
    customerEmail: 'teste@example.com',
    customerPhone: '11999999999',
    customerDocument: '52998224725',
    zipCode: '01001000',
    city: 'São Paulo',
    paymentMethod: 'cartao',
    creditCard: { holderName: 'x', number: '4', expiryMonth: '1', expiryYear: '2030', ccv: '1' },
    items: [],
  };
  const preparar = (opcoes: Parameters<typeof montar>[0]) => {
    const t = montar(opcoes);
    t.service['priceItems'] = jest.fn(async () => []) as never;
    t.service['resolveShipping'] = jest.fn(async () => 0) as never;
    return t;
  };
  const semResposta = async () => {
    throw new Error('socket hang up');
  };
  const cancelou = (t: ReturnType<typeof montar>) =>
    (t.orderDb.updateMany.mock.calls as unknown as [{ data: { status?: string } }][]).some(
      ([a]) => a.data.status === 'cancelado'
    );

  it('não cancela nem convida a pagar de novo quando não dá para saber', async () => {
    const t = preparar({ criarCobranca: semResposta, consultaFalha: true });

    const r = await t.service.create(dto as never);

    expect(r.paid).toBe(false);
    expect(r.paymentUrl).toBeNull();
    expect(r.paymentWarning).toMatch(/Não tente pagar de novo/);
    expect(cancelou(t)).toBe(false);
    expect(t.emailService.sendMoneyAlert).toHaveBeenCalledTimes(1);
    expect(t.emailService.sendOrderAwaitingPayment).not.toHaveBeenCalled();
  });

  it('se o Asaas mostra a cobrança paga, confirma o pedido', async () => {
    const t = preparar({
      criarCobranca: semResposta,
      cobrancas: [{ id: 'pay_9', status: 'CONFIRMED' }],
    });
    const confirmar = jest.fn(async () => ({ ...PEDIDO, status: 'pago' }));
    t.service.markPaidByAsaasPaymentId = confirmar as never;

    const r = await t.service.create(dto as never);

    expect(r.paid).toBe(true);
    expect(confirmar).toHaveBeenCalledWith('pay_9', 'ped-1', { conferido: true });
    expect(cancelou(t)).toBe(false);
  });

  it('cartão recusado continua cancelando o pedido e mostrando o motivo', async () => {
    const t = preparar({
      criarCobranca: async () => {
        throw new AsaasRecusou('Cartão recusado pela operadora.');
      },
    });

    await expect(t.service.create(dto as never)).rejects.toThrow('Cartão recusado');
    expect(cancelou(t)).toBe(true);
  });
});

describe('vencimento da cobrança', () => {
  // 04/12/2026 é sexta-feira.
  const sexta = new Date('2026-12-04T15:00:00.000Z');

  it('boleto conta 3 dias úteis, como o checkout promete', () => {
    expect(vencimentoDaCobranca('boleto', sexta)).toBe('2026-12-09');
  });

  it('Pix continua com 3 dias corridos', () => {
    expect(vencimentoDaCobranca('pix', sexta)).toBe('2026-12-07');
  });

  it('usa o dia de Brasília, não o do servidor', () => {
    expect(vencimentoDaCobranca('pix', new Date('2026-12-05T01:00:00.000Z'))).toBe('2026-12-07');
  });
});
