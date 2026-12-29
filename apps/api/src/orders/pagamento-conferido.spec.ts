import { AsaasRecusou } from '../asaas/asaas.service';
import { OrdersService } from './orders.service';

/**
 * O aviso de pagamento chega por webhook. Antes de o pedido virar "pago", o
 * próprio Asaas é consultado — e uma compra no cartão que o banco não confirmou
 * é desfeita sem deixar cobrança de pé.
 */
const PEDIDO = {
  id: 'ped-1',
  orderNumber: 'NE100001',
  createdAt: new Date('2026-12-01T12:00:00.000Z'),
  status: 'aguardando_pagamento',
  couponCode: null,
  asaasPaymentId: 'pay_1' as string | null,
  customerName: 'Ana',
  customerEmail: 'ana@exemplo.com',
  customerDocument: '52998224725',
  paymentMethod: 'cartao',
  total: 150,
  awaiting3ds: false,
  reviewStatus: null as string | null,
  reviewReasons: [] as string[],
  items: [],
};

interface Cobranca {
  status: string;
  value?: number;
  externalReference?: string | null;
  installment?: string;
  deleted?: boolean;
}

function montar(
  opcoes: { pedido?: Partial<typeof PEDIDO>; cobranca?: Cobranca | Error; total?: number } = {}
) {
  const pedido = { ...PEDIDO, ...opcoes.pedido };
  const gravado: Record<string, unknown>[] = [];
  const orderDb = {
    // Acha pelo vínculo só se ele existir; pela referência, sempre.
    findFirst: jest.fn(async ({ where }: { where: { asaasPaymentId?: string; id?: string } }) =>
      where.id === pedido.id || (where.asaasPaymentId && where.asaasPaymentId === pedido.asaasPaymentId)
        ? pedido
        : null
    ),
    findUnique: jest.fn(async () => {
      const lido = { ...pedido, ...Object.assign({}, ...gravado) };
      const { push } = lido.reviewReasons as { push?: string };
      return push ? { ...lido, reviewReasons: [...pedido.reviewReasons, push] } : lido;
    }),
    updateMany: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
      gravado.push(data);
      return { count: 1 };
    }),
  };
  const asaas = {
    isConfigured: () => true,
    getPayment: jest.fn(async () => {
      if (opcoes.cobranca instanceof Error) throw opcoes.cobranca;
      return opcoes.cobranca ?? { status: 'CONFIRMED', value: 150, externalReference: 'ped-1' };
    }),
    getInstallment: jest.fn(async () => ({ id: 'ins_1', value: opcoes.total ?? 150 })),
    listPaymentsByExternalReference: jest.fn(async () => ({ data: [{ id: 'pay_1', status: 'PENDING' }] })),
    deletePayment: jest.fn(async () => undefined),
  };
  const emailService = {
    sendMoneyAlert: jest.fn(async (_a: { titulo: string; linhas: string[] }) => undefined),
    sendPaymentApproved: jest.fn(async () => undefined),
  };
  const protecao = { registrarRecusaAvisada: jest.fn(async () => undefined) };
  const reconferir = [{ key: 'reconferir:ped-1:pay_1' }];
  const checkoutLock = {
    createMany: jest.fn(async (_a: { data: { key: string }[] }) => ({ count: 1 })),
    findMany: jest.fn(async () => reconferir),
    deleteMany: jest.fn(async () => ({ count: 1 })),
  };
  const service = new OrdersService(
    {
      order: orderDb,
      checkoutLock,
      $transaction: jest.fn(async (fn: (t: unknown) => unknown) => fn({ order: orderDb })),
    } as never,
    asaas as never,
    {} as never,
    {} as never,
    {} as never,
    emailService as never,
    {} as never,
    { sendPurchase: jest.fn(async () => undefined) } as never,
    protecao as never,
    {} as never
  );
  service['esperaDaConferenciaMs'] = 0;
  jest.spyOn(service['logger'], 'error').mockImplementation(() => undefined);
  jest.spyOn(service['logger'], 'warn').mockImplementation(() => undefined);
  const virouPago = () => gravado.some((d) => d.status === 'pago');
  return { service, orderDb, checkoutLock, asaas, emailService, protecao, gravado, virouPago };
}

describe('pagamento conferido no Asaas antes de liberar o pedido', () => {
  it('confirmado: vira pago, e fica gravado quem confirmou', async () => {
    const t = montar();
    await t.service.markPaidByAsaasPaymentId('pay_1', 'ped-1');
    expect(t.asaas.getPayment).toHaveBeenCalledWith('pay_1', expect.any(Number));
    expect(t.gravado).toContainEqual({ status: 'pago', paidVia: 'asaas', awaiting3ds: false });
  });

  it.each<[string, Cobranca | Error]>([
    ['ainda em aberto', { status: 'PENDING', value: 150 }],
    ['já estornada', { status: 'REFUNDED', value: 150 }],
    ['apagada', { status: 'CONFIRMED', value: 150, deleted: true }],
    ['inexistente', new AsaasRecusou('não encontrada', 404)],
  ])('aviso de "pago" com a cobrança %s: não libera, e avisa a equipe', async (_nome, cobranca) => {
    const t = montar({ cobranca });
    await t.service.markPaidByAsaasPaymentId('pay_1', 'ped-1');
    expect(t.virouPago()).toBe(false);
    expect(t.emailService.sendPaymentApproved).not.toHaveBeenCalled();
    expect(t.emailService.sendMoneyAlert.mock.calls[0][0].titulo).toMatch(/não confirmado/);
    expect(t.checkoutLock.createMany.mock.calls[0][0].data[0].key).toBe('reconferir:ped-1:pay_1');
  });

  it('o Asaas atrasou: a tarefa periódica pergunta de novo e confirma', async () => {
    const t = montar();
    expect(await t.service.reconferirPagamentos()).toBe(1);
    expect(t.virouPago()).toBe(true);
    expect(t.checkoutLock.deleteMany).toHaveBeenCalledTimes(1);
  });

  it('ainda em aberto: fica para a próxima rodada, sem repetir o alerta', async () => {
    const t = montar({ cobranca: { status: 'PENDING' } });
    expect(await t.service.reconferirPagamentos()).toBe(0);
    expect(t.checkoutLock.deleteMany).not.toHaveBeenCalled();
    expect(t.emailService.sendMoneyAlert).not.toHaveBeenCalled();
  });

  it('pagou pela segunda cobrança: o pedido passa a apontar para a que foi paga', async () => {
    const t = montar();
    await t.service.markPaidByAsaasPaymentId('pay_2', 'ped-1');
    expect(t.gravado).toContainEqual(
      expect.objectContaining({ status: 'pago', asaasPaymentId: 'pay_2' })
    );
  });

  it('outra parcela do mesmo parcelamento não troca o vínculo', async () => {
    const t = montar({
      cobranca: { status: 'CONFIRMED', value: 50, installment: 'ins_1', externalReference: 'ped-1' },
    });
    await t.service.markPaidByAsaasPaymentId('pay_2', 'ped-1');
    expect(t.virouPago()).toBe(true);
    expect(t.gravado.some((d) => d.asaasPaymentId === 'pay_2' && d.status === 'pago')).toBe(false);
  });

  it('parcela que chega para pedido já enviado nem consulta o Asaas', async () => {
    const t = montar({ pedido: { status: 'enviado' } });
    await t.service.markPaidByAsaasPaymentId('pay_2', 'ped-1');
    expect(t.asaas.getPayment).not.toHaveBeenCalled();
  });

  it('aviso que chega antes de a consulta enxergar: pergunta de novo', async () => {
    const t = montar();
    t.asaas.getPayment.mockResolvedValueOnce({ status: 'PENDING', value: 150, externalReference: 'ped-1' });
    await t.service.markPaidByAsaasPaymentId('pay_1', 'ped-1');
    expect(t.virouPago()).toBe(true);
  });

  it('cobrança de outro pedido não paga este, nem fica vinculada a ele', async () => {
    const t = montar({
      pedido: { asaasPaymentId: null },
      cobranca: { status: 'CONFIRMED', value: 150, externalReference: 'ped-OUTRO' },
    });
    await t.service.markPaidByAsaasPaymentId('pay_9', 'ped-1');
    expect(t.gravado).toEqual([]);
  });

  it('pagou menos que o total: é pago, mas separado para revisão', async () => {
    const t = montar({ cobranca: { status: 'RECEIVED', value: 1, externalReference: 'ped-1' } });
    await t.service.markPaidByAsaasPaymentId('pay_1', 'ped-1');
    expect(t.gravado).toContainEqual(
      expect.objectContaining({
        status: 'pago',
        reviewStatus: 'pendente',
        reviewReasons: { push: 'valor_diferente' },
      })
    );
    expect(t.emailService.sendMoneyAlert.mock.calls[0][0].linhas.join(' ')).toMatch(/menor que o total/);
  });

  it('parcelado compara o total do parcelamento, e não uma parcela', async () => {
    const t = montar({ cobranca: { status: 'CONFIRMED', value: 50, installment: 'ins_1' } });
    await t.service.markPaidByAsaasPaymentId('pay_1', 'ped-1');
    expect(t.gravado[0]).not.toHaveProperty('reviewStatus');
  });

  it.each([new Error('rede'), new AsaasRecusou('chave', 401)])(
    'sem resposta do Asaas o aviso vale como antes: a fila de webhooks não pode parar (%s)',
    async (falha) => {
      const t = montar({ cobranca: falha });
      await t.service.markPaidByAsaasPaymentId('pay_1', 'ped-1');
      expect(t.virouPago()).toBe(true);
    }
  );

  it('pedido em revisão que é pago avisa a equipe', async () => {
    const t = montar({ pedido: { reviewStatus: 'pendente', reviewReasons: ['recusas_recentes'] } });
    await t.service.markPaidByAsaasPaymentId('pay_1', 'ped-1');
    const [alerta] = t.emailService.sendMoneyAlert.mock.calls[0];
    expect(alerta.titulo).toMatch(/Conferir antes de postar/);
    expect(alerta.linhas.join(' ')).toMatch(/recusados/);
  });
});

describe('o cartão não passou, e o Asaas só avisou depois', () => {
  const aviso = (event: string) => ({ event, eventId: 'evt_1', externalReference: 'ped-1' });
  const FALHOU = 'PAYMENT_CREDIT_CARD_THREE_D_SECURE_CHALLENGE_FAILED';
  const pendente: Cobranca = { status: 'PENDING' };

  it('falhou na confirmação do banco: desfaz o pedido e apaga a cobrança', async () => {
    const t = montar({ pedido: { awaiting3ds: true }, cobranca: pendente });
    await t.service.cartaoNaoAprovado('pay_1', aviso(FALHOU));
    expect(t.gravado).toContainEqual({ status: 'cancelado', awaiting3ds: false });
    expect(t.asaas.deletePayment).toHaveBeenCalledWith('pay_1');
    expect(t.protecao.registrarRecusaAvisada).toHaveBeenCalledTimes(1);
  });

  it('avisos fora de ordem: se o Asaas mostra pago, confirma em vez de desfazer', async () => {
    const t = montar({ pedido: { awaiting3ds: true }, cobranca: { status: 'CONFIRMED' } });
    await t.service.cartaoNaoAprovado('pay_1', aviso(FALHOU));
    expect(t.virouPago()).toBe(true);
    expect(t.asaas.deletePayment).not.toHaveBeenCalled();
  });

  it('Asaas sem resposta: não cancela o que pode estar pago, e avisa a equipe', async () => {
    const t = montar({ pedido: { awaiting3ds: true }, cobranca: new Error('rede') });
    await t.service.cartaoNaoAprovado('pay_1', aviso(FALHOU));
    expect(t.gravado).toEqual([]);
    expect(t.asaas.deletePayment).not.toHaveBeenCalled();
    expect(t.emailService.sendMoneyAlert).toHaveBeenCalledTimes(1);
  });

  it('análise de risco reprovou um cartão na fatura do Pix: o Pix continua de pé', async () => {
    const t = montar({ pedido: { paymentMethod: 'pix' }, cobranca: pendente });
    await t.service.cartaoNaoAprovado('pay_1', aviso('PAYMENT_REPROVED_BY_RISK_ANALYSIS'));
    expect(t.gravado).toEqual([]);
  });

  it('recusa na fatura do Asaas conta, mas não tira a fatura da cliente', async () => {
    const t = montar({ cobranca: pendente });
    await t.service.cartaoNaoAprovado('pay_1', aviso('PAYMENT_CREDIT_CARD_CAPTURE_REFUSED'));
    expect(t.protecao.registrarRecusaAvisada).toHaveBeenCalledTimes(1);
    expect(t.gravado).toEqual([]);
    expect(t.asaas.deletePayment).not.toHaveBeenCalled();
  });

  it('reprovada na análise de risco: desfaz e avisa a equipe', async () => {
    const t = montar({ cobranca: pendente });
    await t.service.cartaoNaoAprovado('pay_1', aviso('PAYMENT_REPROVED_BY_RISK_ANALYSIS'));
    expect(t.gravado).toContainEqual({ status: 'cancelado', awaiting3ds: false });
    expect(t.emailService.sendMoneyAlert).toHaveBeenCalledTimes(1);
  });

  it('pedido já pago não é tocado', async () => {
    const t = montar({ pedido: { status: 'pago', awaiting3ds: true } });
    await t.service.cartaoNaoAprovado('pay_1', aviso(FALHOU));
    expect(t.gravado).toEqual([]);
  });
});
