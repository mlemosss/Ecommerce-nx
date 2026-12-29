import { AsaasRecusou } from '../asaas/asaas.service';
import { OrdersService } from './orders.service';

/** 3D Secure e o que cada fim de tentativa registra na proteção do checkout. */
const CARTAO = { holderName: 'ANA', number: '4111111111111111', expiryMonth: '05', expiryYear: '2030', ccv: '123' };
const APARELHO = {
  colorDepth: 24,
  screenHeight: 900,
  screenWidth: 1440,
  timeZoneOffset: -3,
  language: 'pt-BR',
  userAgent: 'Mozilla/5.0',
};
const dto = (extra: Record<string, unknown> = {}) =>
  ({
    customerName: 'Ana',
    customerEmail: 'ana@exemplo.com',
    customerPhone: '11999999999',
    customerDocument: '52998224725',
    zipCode: '01001000',
    city: 'São Paulo',
    number: '10',
    paymentMethod: 'cartao',
    creditCard: CARTAO,
    subtotal: 150,
    discount: 0,
    items: [],
    ...extra,
  } as never);

interface Opcoes {
  cobrar?: () => Promise<unknown>;
  motivos?: string[];
  /** Compra anterior que ainda espera o banco. */
  anterior?: Record<string, unknown>;
  /** O que o Asaas diz da cobrança anterior. */
  statusAnterior?: string;
}

function montar(opcoes: Opcoes = {}) {
  const novo = {
    id: 'ped-1',
    orderNumber: 'NE100001',
    status: 'aguardando_pagamento',
    total: 150,
    customerName: 'Ana',
    items: [],
  };
  const orderDb = {
    create: jest.fn(async (_a: { data: Record<string, unknown> }) => novo),
    update: jest.fn(async (_a: { data: Record<string, unknown> }) => novo),
    updateMany: jest.fn(async (_a: { where: object; data: object }) => ({ count: 1 })),
    findUniqueOrThrow: jest.fn(async () => ({ ...novo, status: 'pago' })),
    findUnique: jest.fn(async () => opcoes.anterior ?? null),
    findFirst: jest.fn(async (_a: { where: Record<string, unknown> }) => opcoes.anterior ?? null),
  };
  const asaas = {
    isConfigured: () => true,
    createCustomer: jest.fn(async () => ({ id: 'cus_1' })),
    createPayment: jest.fn(
      opcoes.cobrar ?? (async () => ({ id: 'pay_1', status: 'CONFIRMED', invoiceUrl: 'u' }))
    ) as jest.Mock,
    getPayment: jest.fn(async () => {
      if (!opcoes.statusAnterior) throw new Error('rede');
      return { status: opcoes.statusAnterior };
    }),
    listPaymentsByExternalReference: jest.fn(async () => ({
      data: [{ id: 'pay_0', status: opcoes.statusAnterior }],
    })),
    deletePayment: jest.fn(async () => undefined),
  };
  const avaliacao = { tentativaId: 't1', identidade: {}, motivos: opcoes.motivos ?? [] };
  const protecao = {
    avaliar: jest.fn(async () => avaliacao),
    registrarResultado: jest.fn(async () => undefined),
    alertar: jest.fn(async () => undefined),
  };
  const emailService = {
    sendOrderAwaitingPayment: jest.fn(async () => undefined),
    sendOrderConfirmed: jest.fn(async () => undefined),
    sendMoneyAlert: jest.fn(async () => undefined),
  };
  const service = new OrdersService(
    {
      order: orderDb,
      customer: { findUnique: jest.fn(async () => null), create: jest.fn(async () => ({ id: 'c1' })) },
      $transaction: jest.fn(async (fn: (t: unknown) => unknown) => fn({ order: orderDb })),
    } as never,
    asaas as never,
    {} as never,
    { get: jest.fn(async () => null) } as never,
    {} as never,
    emailService as never,
    { markRecovered: jest.fn(async () => undefined) } as never,
    { sendPurchase: jest.fn(async () => undefined) } as never,
    protecao as never,
    {} as never
  );
  service['priceItems'] = jest.fn(async () => []) as never;
  service['resolveShipping'] = jest.fn(async () => 0) as never;
  jest.spyOn(service['logger'], 'error').mockImplementation(() => undefined);
  const registrado = () => (protecao.registrarResultado.mock.calls[0] as unknown[])[1];
  return { service, orderDb, asaas, protecao, emailService, registrado };
}

describe('o que cada tentativa registra', () => {
  it('aprovada', async () => {
    const t = montar();
    await t.service.create(dto(), '203.0.113.7');
    expect(t.registrado()).toBe('aprovada');
  });

  it('cartão recusado pelo banco conta como recusa', async () => {
    const t = montar({
      cobrar: async () => {
        throw new AsaasRecusou('Transação não autorizada.', 400, 'invalid_creditCard');
      },
    });
    await expect(t.service.create(dto(), '203.0.113.7')).rejects.toThrow(/não autorizada/);
    expect(t.registrado()).toBe('recusada');
    expect(t.protecao.alertar).not.toHaveBeenCalled();
  });

  it('recusa que não é do cartão não bloqueia ninguém', async () => {
    const t = montar({
      cobrar: async () => {
        throw new AsaasRecusou('CEP inválido', 400, 'invalid_postalCode');
      },
    });
    await expect(t.service.create(dto(), '203.0.113.7')).rejects.toThrow();
    expect(t.registrado()).toBe('nao_cobrada');
  });

  it('cartão sem os dados do cartão não vira fatura aberta para qualquer cartão', async () => {
    const t = montar();
    await expect(t.service.create(dto({ creditCard: undefined }), '203.0.113.7')).rejects.toThrow(
      /dados do cartão/
    );
    expect(t.asaas.createPayment).not.toHaveBeenCalled();
  });

  it('conta do Asaas recusando tudo avisa a equipe', async () => {
    const t = montar({
      cobrar: async () => {
        throw new AsaasRecusou('3DS não habilitado', 400, 'invalid_action');
      },
    });
    await expect(t.service.create(dto(), '203.0.113.7')).rejects.toThrow();
    expect(t.protecao.alertar).toHaveBeenCalledTimes(1);
  });

  it('barrada: não vira cliente, pedido nem cobrança', async () => {
    const t = montar();
    t.protecao.avaliar.mockRejectedValueOnce(new Error('429'));
    await expect(t.service.create(dto(), '203.0.113.7')).rejects.toThrow('429');
    expect(t.orderDb.create).not.toHaveBeenCalled();
    expect(t.asaas.createCustomer).not.toHaveBeenCalled();
  });

  it('suspeita: cobra, e grava os motivos no pedido', async () => {
    const t = montar({ motivos: ['recusas_recentes'] });
    await t.service.create(dto(), '203.0.113.7');
    expect(t.orderDb.create.mock.calls[0][0].data).toMatchObject({
      reviewStatus: 'pendente',
      reviewReasons: ['recusas_recentes'],
    });
    expect(t.asaas.createPayment).toHaveBeenCalledTimes(1);
  });
});

describe('confirmação do banco (3D Secure)', () => {
  const loja = process.env.STOREFRONT_URL;
  beforeEach(() => {
    process.env.ASAAS_3DS = '1';
    process.env.STOREFRONT_URL = 'https://www.noexcusenx.com.br';
  });
  afterEach(() => {
    delete process.env.ASAAS_3DS;
    if (loja === undefined) delete process.env.STOREFRONT_URL;
    else process.env.STOREFRONT_URL = loja;
  });

  const enviado = (t: ReturnType<typeof montar>) => t.asaas.createPayment.mock.calls[0][0];

  it('desligada, nada dela vai para o Asaas', async () => {
    delete process.env.ASAAS_3DS;
    const t = montar();
    await t.service.create(dto({ deviceInfo: APARELHO }), '203.0.113.7');
    expect(enviado(t)).not.toHaveProperty('threeDSecure');
    expect(enviado(t)).not.toHaveProperty('deviceInfo');
  });

  it('manda o aparelho, o IP visto pelo servidor e para onde voltar', async () => {
    const t = montar();
    await t.service.create(dto({ deviceInfo: APARELHO }), '::ffff:203.0.113.7');
    expect(enviado(t).deviceInfo).toEqual({ ...APARELHO, remoteIp: '203.0.113.7' });
    const volta = new URL(enviado(t).threeDSecure.callbackUrl);
    expect(volta.origin + volta.pathname).toBe('https://www.noexcusenx.com.br/pedido-confirmado');
    expect(volta.searchParams.get('id')).toBe('ped-1');
    expect(volta.searchParams.get('banco')).toBe('1');
  });

  it('o banco pede confirmação: devolve o endereço e não manda e-mail com link de pagar', async () => {
    const t = montar({
      cobrar: async () => ({
        id: 'pay_1',
        status: 'PENDING',
        invoiceUrl: 'u',
        threeDSecureChallengeUrl: 'https://banco/desafio',
      }),
    });
    const r = await t.service.create(dto({ deviceInfo: APARELHO }), '203.0.113.7');
    expect(r).toMatchObject({
      paid: false,
      challengeUrl: 'https://banco/desafio',
      paymentUrl: null,
    });
    expect(t.orderDb.update.mock.calls[0][0].data).toMatchObject({ awaiting3ds: true });
    expect(t.emailService.sendOrderAwaitingPayment).not.toHaveBeenCalled();
    expect(t.registrado()).toBe('pendente');
  });

  it('sem os dados do aparelho não segue: seria um jeito de pular a confirmação', async () => {
    const t = montar();
    await expect(t.service.create(dto(), '203.0.113.7')).rejects.toThrow(/Atualize a página/);
    expect(t.asaas.createPayment).not.toHaveBeenCalled();
    expect(t.protecao.avaliar).not.toHaveBeenCalled();
  });

  it('IPv6, que o Asaas não aceita aqui: cobra sem ela e separa para revisão', async () => {
    const t = montar();
    await t.service.create(dto({ deviceInfo: APARELHO }), '2804:14c:5b:8a00::1');
    expect(enviado(t)).not.toHaveProperty('threeDSecure');
    expect(t.orderDb.create.mock.calls[0][0].data).toMatchObject({ reviewReasons: ['sem_3ds'] });
  });

  it('Pix não pede confirmação nenhuma', async () => {
    const t = montar({ cobrar: async () => ({ id: 'pay_1', status: 'PENDING', invoiceUrl: 'u' }) });
    await t.service.create(dto({ paymentMethod: 'pix', creditCard: undefined }), '203.0.113.7');
    expect(enviado(t)).not.toHaveProperty('threeDSecure');
  });

  describe('voltou da página do banco sem confirmar', () => {
    const CHAVE = 'chave-da-compra-0001';
    const esperando = {
      id: 'ped-0',
      orderNumber: 'NE100000',
      status: 'aguardando_pagamento',
      awaiting3ds: true,
      asaasPaymentId: 'pay_0',
      createdAt: new Date(),
      items: [],
    };
    const comprar = (t: ReturnType<typeof montar>, extra = {}) =>
      t.service.create(dto({ deviceInfo: APARELHO, checkoutKey: CHAVE, ...extra }), '203.0.113.7');

    it('tentou de novo: apaga a cobrança antiga antes de abrir a nova', async () => {
      const t = montar({ anterior: esperando, statusAnterior: 'PENDING' });
      await comprar(t);
      expect(t.asaas.deletePayment).toHaveBeenCalledWith('pay_0');
      expect(t.asaas.deletePayment.mock.invocationCallOrder[0]).toBeLessThan(
        t.asaas.createPayment.mock.invocationCallOrder[0]
      );
      const gravado = t.orderDb.updateMany.mock.calls.map(([a]) => a.data);
      expect(gravado).toContainEqual({ status: 'cancelado', awaiting3ds: false });
      // Sem soltar a chave, o índice único recusaria a compra nova.
      expect(gravado).toContainEqual({ checkoutKey: null });
    });

    it('o banco já tinha aprovado: responde pago e não cobra outra vez', async () => {
      const t = montar({ anterior: esperando, statusAnterior: 'CONFIRMED' });
      const pagar = jest
        .spyOn(t.service, 'markPaidByAsaasPaymentId')
        .mockResolvedValue(null as never);
      expect(await comprar(t)).toMatchObject({ paid: true });
      expect(pagar).toHaveBeenCalledWith('pay_0', 'ped-0', { conferido: true });
      expect(t.asaas.createPayment).not.toHaveBeenCalled();
    });

    it('Asaas sem resposta: não abre outra cobrança', async () => {
      const t = montar({ anterior: esperando });
      await expect(comprar(t)).rejects.toThrow(/ainda está respondendo/);
      expect(t.asaas.createPayment).not.toHaveBeenCalled();
    });

    it('cobrança que sumiu do Asaas não prende a cliente', async () => {
      const t = montar({ anterior: esperando });
      t.asaas.getPayment.mockRejectedValue(new AsaasRecusou('não existe', 404));
      t.asaas.listPaymentsByExternalReference.mockResolvedValue({ data: [] });
      await comprar(t);
      expect(t.asaas.createPayment).toHaveBeenCalledTimes(1);
    });

    it('em análise depois de o banco confirmar: não desfaz nem cobra de novo', async () => {
      const t = montar({ anterior: esperando, statusAnterior: 'AWAITING_RISK_ANALYSIS' });
      await expect(comprar(t)).rejects.toThrow(/em análise/);
      expect(t.asaas.deletePayment).not.toHaveBeenCalled();
      expect(t.asaas.createPayment).not.toHaveBeenCalled();
    });

    const NO_PIX = { checkoutKey: undefined, paymentMethod: 'pix', creditCard: undefined };

    it('trocou para o Pix: a do cartão é encerrada, e só ela', async () => {
      const t = montar({ anterior: esperando, statusAnterior: 'PENDING' });
      await comprar(t, { ...NO_PIX, pedidoNoBanco: 'ped-0' });
      expect(t.orderDb.findFirst.mock.calls[0][0].where).toEqual({
        id: 'ped-0',
        awaiting3ds: true,
        status: 'aguardando_pagamento',
        customerEmail: { equals: 'ana@exemplo.com', mode: 'insensitive' },
        customerDocument: '52998224725',
      });
      expect(t.asaas.deletePayment).toHaveBeenCalledWith('pay_0');
      expect(t.asaas.createPayment).toHaveBeenCalledTimes(1);
    });

    it('e-mail e CPF, sem o id do pedido, não desfazem a compra de ninguém', async () => {
      const t = montar({ anterior: esperando, statusAnterior: 'PENDING' });
      await comprar(t, NO_PIX);
      expect(t.orderDb.findFirst).not.toHaveBeenCalled();
      expect(t.asaas.deletePayment).not.toHaveBeenCalled();
    });
  });
});
