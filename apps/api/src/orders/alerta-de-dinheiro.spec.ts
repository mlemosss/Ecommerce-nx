import { OrdersService } from './orders.service';

/**
 * Chargeback, estorno feito direto no Asaas, dinheiro em pedido cancelado e
 * pagamento sem pedido iam só para o log da Vercel — que ninguém abre por
 * hábito. Cada um desses é dinheiro que pede uma decisão humana: agora a
 * equipe recebe um e-mail.
 */
const PEDIDO = {
  id: 'ped-1',
  orderNumber: 'NX-1042',
  createdAt: new Date('2026-09-01T12:00:00.000Z'),
  couponCode: null,
  asaasPaymentId: 'pay_123',
  total: 189.9,
  customerName: 'Ana Souza',
  customerEmail: 'ana@exemplo.com',
  items: [],
};

function montar(pedido: (typeof PEDIDO & { status: string }) | null) {
  const prisma = {
    order: {
      findFirst: jest.fn(async () => pedido),
      updateMany: jest.fn(async () => ({ count: 0 })),
    },
    $transaction: jest.fn(),
  };
  const emailService = { sendMoneyAlert: jest.fn(async () => undefined) };
  const service = new OrdersService(
    prisma as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    emailService as never,
    {} as never,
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
  return { service, prisma, emailService };
}

describe('alerta de dinheiro para a equipe', () => {
  it('chargeback em pedido pago: avisa, e não mexe no pedido', async () => {
    const t = montar({ ...PEDIDO, status: 'enviado' });

    await t.service.markCancelledByAsaasPaymentId('pay_123', { event: 'PAYMENT_CHARGEBACK_REQUESTED' });

    expect(t.emailService.sendMoneyAlert).toHaveBeenCalledTimes(1);
    const [alerta] = t.emailService.sendMoneyAlert.mock.calls[0] as unknown as [
      { titulo: string; linhas: string[] },
    ];
    expect(alerta.titulo).toMatch(/Chargeback/);
    expect(alerta.titulo).toMatch(/NX-1042/);
    expect(t.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('estorno feito no painel do Asaas em pedido pago: avisa', async () => {
    const t = montar({ ...PEDIDO, status: 'pago' });

    await t.service.markCancelledByAsaasPaymentId('pay_123', { event: 'PAYMENT_REFUNDED' });

    expect(t.emailService.sendMoneyAlert).toHaveBeenCalledTimes(1);
    const [alerta] = t.emailService.sendMoneyAlert.mock.calls[0] as unknown as [{ titulo: string }];
    expect(alerta.titulo).toMatch(/Estorno/);
  });

  it('cobrança apagada no Asaas (a própria lojista limpando duplicidade): não avisa', async () => {
    const t = montar({ ...PEDIDO, status: 'pago' });

    await t.service.markCancelledByAsaasPaymentId('pay_123', { event: 'PAYMENT_DELETED' });

    expect(t.emailService.sendMoneyAlert).not.toHaveBeenCalled();
  });

  it('pagamento confirmado para pedido CANCELADO: avisa', async () => {
    const t = montar({ ...PEDIDO, status: 'cancelado' });

    await t.service.markPaidByAsaasPaymentId('pay_123');

    expect(t.emailService.sendMoneyAlert).toHaveBeenCalledTimes(1);
    const [alerta] = t.emailService.sendMoneyAlert.mock.calls[0] as unknown as [{ titulo: string }];
    expect(alerta.titulo).toMatch(/cancelado/i);
  });

  it('pagamento confirmado que não acha pedido nenhum: avisa', async () => {
    const t = montar(null);

    await t.service.markPaidByAsaasPaymentId('pay_999', 'ped-sumido');

    expect(t.emailService.sendMoneyAlert).toHaveBeenCalledTimes(1);
    const [alerta] = t.emailService.sendMoneyAlert.mock.calls[0] as unknown as [
      { titulo: string; linhas: string[] },
    ];
    expect(alerta.linhas.join(' ')).toMatch(/pay_999/);
  });

  it('e-mail de alerta que falha não derruba o webhook', async () => {
    const t = montar({ ...PEDIDO, status: 'enviado' });
    t.emailService.sendMoneyAlert.mockRejectedValueOnce(new Error('Resend fora'));

    await expect(
      t.service.markCancelledByAsaasPaymentId('pay_123', { event: 'PAYMENT_CHARGEBACK_REQUESTED' })
    ).resolves.toBeTruthy();
  });
});
