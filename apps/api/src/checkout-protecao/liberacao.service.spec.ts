import { AsaasRecusou } from '../asaas/asaas.service';
import { LiberacaoDoPedido, PedidoParaLiberar } from './liberacao.service';

function montar(cobranca: { status: string; value?: number; deleted?: boolean } | Error, configurado = true) {
  const prisma = { order: { updateMany: jest.fn(async (_a: { data: object }) => ({ count: 1 })) } };
  const asaas = {
    isConfigured: () => configurado,
    getPayment: jest.fn(async () => {
      if (cobranca instanceof Error) throw cobranca;
      return cobranca;
    }),
  };
  const service = new LiberacaoDoPedido(prisma as never, asaas as never);
  jest.spyOn(service['logger'], 'error').mockImplementation(() => undefined);
  return { service, prisma, asaas };
}

const pedido = (extra: Partial<PedidoParaLiberar> = {}): PedidoParaLiberar => ({
  id: 'ped-1',
  orderNumber: 'NE100001',
  status: 'pago',
  total: 150,
  asaasPaymentId: 'pay_1',
  paidVia: 'asaas',
  reviewStatus: null,
  reviewReasons: [],
  ...extra,
});

describe('antes de a peça sair', () => {
  it.each(['CONFIRMED', 'RECEIVED'])('pago no Asaas (%s): libera', async (status) => {
    const t = montar({ status });
    await expect(t.service.exigir(pedido())).resolves.toBeUndefined();
    expect(t.prisma.order.updateMany).not.toHaveBeenCalled();
  });

  it.each(['REFUNDED', 'CHARGEBACK_REQUESTED', 'CHARGEBACK_DISPUTE'])(
    'dinheiro voltando (%s): trava e manda para revisão',
    async (status) => {
      const t = montar({ status });
      await expect(t.service.exigir(pedido())).rejects.toThrow(/revisão/);
      expect(t.prisma.order.updateMany.mock.calls[0][0].data).toMatchObject({
        reviewStatus: 'pendente',
        reviewReasons: ['pagamento_devolvido'],
      });
    }
  );

  it('em revisão nem pergunta ao Asaas', async () => {
    const t = montar({ status: 'CONFIRMED' });
    await expect(t.service.exigir(pedido({ reviewStatus: 'pendente' }))).rejects.toThrow(/em revisão/);
    expect(t.asaas.getPayment).not.toHaveBeenCalled();
  });

  it('liberado por outro motivo não vale para uma contestação que veio depois', async () => {
    const t = montar({ status: 'CHARGEBACK_REQUESTED' });
    await expect(
      t.service.exigir(pedido({ reviewStatus: 'aprovado', reviewReasons: ['recusas_recentes'] }))
    ).rejects.toThrow();
  });

  it('a lojista já viu este motivo e liberou: passa', async () => {
    const t = montar({ status: 'REFUNDED' });
    await expect(
      t.service.exigir(pedido({ reviewStatus: 'aprovado', reviewReasons: ['pagamento_devolvido'] }))
    ).resolves.toBeUndefined();
  });

  it('o Asaas diz que não está pago, e foi ele que confirmou: trava', async () => {
    await expect(montar({ status: 'PENDING' }).service.exigir(pedido())).rejects.toThrow(/não confirma/);
    await expect(
      montar(new AsaasRecusou('x', 404)).service.exigir(pedido())
    ).rejects.toThrow(/não confirma/);
  });

  it.each(['manual', null])('recebido por fora (%s): cobrança em aberto não trava', async (paidVia) => {
    await expect(montar({ status: 'PENDING' }).service.exigir(pedido({ paidVia }))).resolves.toBeUndefined();
  });

  it('sem resposta do Asaas não há envio, e o pedido não vai para revisão por isso', async () => {
    const t = montar(new Error('rede'));
    await expect(t.service.exigir(pedido())).rejects.toThrow(/Tente de novo/);
    expect(t.prisma.order.updateMany).not.toHaveBeenCalled();
  });

  it('chave do Asaas recusada: diz o que é, em vez de "tente de novo"', async () => {
    const t = montar(new AsaasRecusou('chave', 401));
    await expect(t.service.exigir(pedido())).rejects.toThrow(/recusou a chave/);
  });

  it('pago por menos que o total: trava e manda para revisão', async () => {
    const t = montar({ status: 'RECEIVED', value: 10 });
    await expect(t.service.exigir(pedido())).rejects.toThrow(/menor que o total/);
  });

  it('pedido sem cobrança no Asaas segue como sempre', async () => {
    await expect(
      montar(new Error('não devia')).service.exigir(pedido({ asaasPaymentId: null }))
    ).resolves.toBeUndefined();
  });

  it.each(['aguardando_pagamento', 'cancelado'])('pedido %s não é enviado', async (status) => {
    await expect(montar({ status: 'CONFIRMED' }).service.exigir(pedido({ status }))).rejects.toThrow(
      /pedido pago/
    );
  });
});
