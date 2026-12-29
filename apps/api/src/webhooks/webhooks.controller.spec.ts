import { Logger } from '@nestjs/common';
import { WebhooksController } from './webhooks.controller';

/**
 * O webhook so sabia achar `Order`. Cobranca de venda rapida leva
 * `externalReference: "sale:<id>"` e precisa ir para o SalesService; pedido
 * continua exatamente como era.
 */
function montar(opcoes: { vendaPorPagamento?: boolean } = {}) {
  const orders = {
    markPaidByAsaasPaymentId: jest.fn(async () => null),
    markCancelledByAsaasPaymentId: jest.fn(async () => null),
    cartaoNaoAprovado: jest.fn(async () => null),
  };
  const sales = {
    existsByAsaasPaymentId: jest.fn(async () => opcoes.vendaPorPagamento ?? false),
    markPaidByAsaasPaymentId: jest.fn(async () => null),
    markCancelledByAsaasPaymentId: jest.fn(async () => true),
  };
  const controller = new WebhooksController(orders as never, sales as never);
  const receber = (event: string, referencia?: string | null) =>
    controller.handleAsaas('token-teste', { event, payment: { id: 'pay_1', externalReference: referencia } });
  return { orders, sales, receber };
}

describe('WebhooksController — despacho', () => {
  const tokenOriginal = process.env.ASAAS_WEBHOOK_TOKEN;
  beforeEach(() => {
    process.env.ASAAS_WEBHOOK_TOKEN = 'token-teste';
  });
  afterAll(() => {
    if (tokenOriginal === undefined) delete process.env.ASAAS_WEBHOOK_TOKEN;
    else process.env.ASAAS_WEBHOOK_TOKEN = tokenOriginal;
  });

  it('referencia sale:<id> vai para vendas e nao toca em pedidos', async () => {
    const t = montar();

    await t.receber('PAYMENT_CONFIRMED', 'sale:abc');

    expect(t.sales.markPaidByAsaasPaymentId).toHaveBeenCalledWith('pay_1', 'sale:abc');
    expect(t.orders.markPaidByAsaasPaymentId).not.toHaveBeenCalled();
  });

  it('PAYMENT_RECEIVED (liquidacao) de venda tambem vai para vendas', async () => {
    const t = montar();

    await t.receber('PAYMENT_RECEIVED', 'sale:abc');

    expect(t.sales.markPaidByAsaasPaymentId).toHaveBeenCalled();
  });

  it('sem prefixo mas com cobranca conhecida de venda: vai para vendas', async () => {
    const t = montar({ vendaPorPagamento: true });

    await t.receber('PAYMENT_CONFIRMED', undefined);

    expect(t.sales.markPaidByAsaasPaymentId).toHaveBeenCalledWith('pay_1', undefined);
    expect(t.orders.markPaidByAsaasPaymentId).not.toHaveBeenCalled();
  });

  it('pedido segue como sempre (id cru no externalReference)', async () => {
    const t = montar();

    await t.receber('PAYMENT_CONFIRMED', 'cmpedido1');

    expect(t.orders.markPaidByAsaasPaymentId).toHaveBeenCalledWith('pay_1', 'cmpedido1');
    expect(t.sales.markPaidByAsaasPaymentId).not.toHaveBeenCalled();
  });

  it('vencimento de venda NAO cancela: so avisa no log e segue aguardando', async () => {
    const t = montar();
    const aviso = jest.spyOn(Logger.prototype, 'warn').mockImplementation();

    await t.receber('PAYMENT_OVERDUE', 'sale:abc');

    expect(t.sales.markCancelledByAsaasPaymentId).not.toHaveBeenCalled();
    expect(t.orders.markCancelledByAsaasPaymentId).not.toHaveBeenCalled();
    expect(aviso).toHaveBeenCalledWith(expect.stringContaining('pay_1'));
    expect(aviso).toHaveBeenCalledWith(expect.stringContaining('sale:abc'));
    aviso.mockRestore();
  });

  it.each(['PAYMENT_REFUNDED', 'PAYMENT_DELETED', 'PAYMENT_CHARGEBACK_REQUESTED'])(
    '%s de venda continua indo para o cancelamento de vendas',
    async (evento) => {
      const t = montar();

      await t.receber(evento, 'sale:abc');

      expect(t.sales.markCancelledByAsaasPaymentId).toHaveBeenCalledWith('pay_1', 'sale:abc');
      expect(t.orders.markCancelledByAsaasPaymentId).not.toHaveBeenCalled();
    }
  );

  it('vencimento de pedido cancela como expirado e nao toca em vendas', async () => {
    const t = montar();

    await t.receber('PAYMENT_OVERDUE', 'cmpedido1');

    expect(t.orders.markCancelledByAsaasPaymentId).toHaveBeenCalledWith('pay_1', { expired: true });
    expect(t.sales.markCancelledByAsaasPaymentId).not.toHaveBeenCalled();
    expect(t.sales.markPaidByAsaasPaymentId).not.toHaveBeenCalled();
  });

  it('estorno de pedido continua indo para pedidos', async () => {
    const t = montar();

    await t.receber('PAYMENT_REFUNDED', 'cmpedido1');

    expect(t.orders.markCancelledByAsaasPaymentId).toHaveBeenCalledWith('pay_1', {
      event: 'PAYMENT_REFUNDED',
    });
    expect(t.sales.markCancelledByAsaasPaymentId).not.toHaveBeenCalled();
  });

  it('evento que a loja nao trata nem consulta o banco de vendas', async () => {
    const t = montar();

    await expect(t.receber('PAYMENT_CREATED', 'sale:abc')).resolves.toEqual({ received: true });

    expect(t.sales.existsByAsaasPaymentId).not.toHaveBeenCalled();
    expect(t.sales.markPaidByAsaasPaymentId).not.toHaveBeenCalled();
  });

  it.each([
    'PAYMENT_CREDIT_CARD_CAPTURE_REFUSED',
    'PAYMENT_CREDIT_CARD_THREE_D_SECURE_CHALLENGE_FAILED',
    'PAYMENT_REPROVED_BY_RISK_ANALYSIS',
  ])('%s avisa os pedidos, e nunca as vendas de balcao', async (evento) => {
    const t = montar();
    await t.receber(evento, 'cmpedido1');
    expect(t.orders.cartaoNaoAprovado).toHaveBeenCalledWith('pay_1', {
      event: evento,
      eventId: undefined,
      externalReference: 'cmpedido1',
    });

    const venda = montar();
    await venda.receber(evento, 'sale:abc');
    expect(venda.orders.cartaoNaoAprovado).not.toHaveBeenCalled();
    expect(venda.sales.markCancelledByAsaasPaymentId).not.toHaveBeenCalled();
  });

  it.each([undefined, '', 'token-errado', 'token-teste2'])('token %s e recusado', async (token) => {
    const controller = new WebhooksController({} as never, {} as never);
    await expect(
      controller.handleAsaas(token, { event: 'PAYMENT_CONFIRMED', payment: { id: 'pay_1' } })
    ).rejects.toThrow(/inválido/);
  });
});
