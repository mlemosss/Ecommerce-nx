import { NewsletterService } from './newsletter.service';

const AGORA = new Date('2026-12-10T12:00:00.000Z');
const DIA = 24 * 60 * 60 * 1000;

function inscrita(campos: Record<string, unknown>) {
  return { id: 'n1', email: 'ana@exemplo.com', unsubscribeToken: 'tk1', unsubscribedAt: null, ...campos };
}

function montar(opcoes: { devidas: Record<string, unknown>[]; pedidosPagos?: number }) {
  const prisma = {
    newsletterSubscriber: {
      findMany: jest.fn(async () => opcoes.devidas),
      update: jest.fn(async () => ({})),
    },
    storeSettings: { findUnique: jest.fn(async () => null) },
    coupon: { findUnique: jest.fn(async () => null) },
    order: { count: jest.fn(async () => opcoes.pedidosPagos ?? 0) },
    orderItem: {
      groupBy: jest.fn(async () => [
        { productId: 'p2', _sum: { quantity: 9 } },
        { productId: 'p1', _sum: { quantity: 5 } },
      ]),
    },
    product: {
      findMany: jest.fn(async () => [
        { id: 'p1', name: 'Top Preto', slug: 'top-preto', price: 129.9 },
        { id: 'p2', name: 'Legging Preta', slug: 'legging-preta', price: 189.9 },
      ]),
    },
  };
  const email = { sendNewsletter: jest.fn(async () => 'enviado') };
  const service = new NewsletterService(prisma as never, email as never);
  return { service, prisma, email };
}

describe('sequência da newsletter no varredor', () => {
  it('só busca ativas com etapa vencida', async () => {
    const t = montar({ devidas: [] });
    await t.service.runScheduled(AGORA);
    expect(t.prisma.newsletterSubscriber.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { unsubscribedAt: null, step: { in: ['d3', 'd7'] }, nextSendAt: { lte: AGORA } },
      })
    );
  });

  it('D3 vencido: envia e agenda o D7 para 4 dias depois', async () => {
    const t = montar({ devidas: [inscrita({ step: 'd3' })] });
    const r = await t.service.runScheduled(AGORA);
    expect(t.email.sendNewsletter).toHaveBeenCalledWith('d3', 'ana@exemplo.com', { token: 'tk1', cupom: null });
    expect(t.prisma.newsletterSubscriber.update).toHaveBeenCalledWith({
      where: { id: 'n1' },
      data: { step: 'd7', nextSendAt: new Date(AGORA.getTime() + 4 * DIA) },
    });
    expect(r).toEqual({ enviados: 1, pulados: 0, falhas: 0 });
  });

  it('D7 para quem não comprou: as mais vendidas na ordem de venda, e encerra', async () => {
    const t = montar({ devidas: [inscrita({ step: 'd7' })] });
    await t.service.runScheduled(AGORA);
    expect(t.email.sendNewsletter).toHaveBeenCalledWith('d7', 'ana@exemplo.com', {
      token: 'tk1',
      cupom: null,
      produtos: [
        { name: 'Legging Preta', slug: 'legging-preta', price: 189.9 },
        { name: 'Top Preto', slug: 'top-preto', price: 129.9 },
      ],
    });
    expect(t.prisma.newsletterSubscriber.update).toHaveBeenCalledWith({
      where: { id: 'n1' },
      data: { step: 'fim', nextSendAt: null },
    });
  });

  it('D7 é pulado para quem já tem pedido pago com o mesmo e-mail', async () => {
    const t = montar({ devidas: [inscrita({ step: 'd7' })], pedidosPagos: 1 });
    const r = await t.service.runScheduled(AGORA);
    expect(t.email.sendNewsletter).not.toHaveBeenCalled();
    expect(t.prisma.order.count).toHaveBeenCalledWith({
      where: {
        customerEmail: { equals: 'ana@exemplo.com', mode: 'insensitive' },
        status: { in: ['pago', 'enviado'] },
      },
    });
    expect(t.prisma.newsletterSubscriber.update).toHaveBeenCalledWith({
      where: { id: 'n1' },
      data: { step: 'fim', nextSendAt: null },
    });
    expect(r).toEqual({ enviados: 0, pulados: 1, falhas: 0 });
  });

  it('etapa desligada: avança sem enviar (não dispara atrasado quando religar)', async () => {
    const t = montar({ devidas: [inscrita({ step: 'd3' })] });
    t.email.sendNewsletter.mockResolvedValueOnce('desligado');
    const r = await t.service.runScheduled(AGORA);
    expect(t.prisma.newsletterSubscriber.update).toHaveBeenCalled();
    expect(r).toEqual({ enviados: 0, pulados: 1, falhas: 0 });
  });

  it('falha de uma não trava as outras, e a dela fica para a próxima rodada', async () => {
    const t = montar({
      devidas: [inscrita({ id: 'n1', step: 'd3' }), inscrita({ id: 'n2', email: 'bia@exemplo.com', step: 'd3' })],
    });
    t.email.sendNewsletter.mockRejectedValueOnce(new Error('resend fora')).mockResolvedValueOnce('enviado');
    const r = await t.service.runScheduled(AGORA);
    expect(t.prisma.newsletterSubscriber.update).toHaveBeenCalledTimes(1);
    expect(t.prisma.newsletterSubscriber.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'n2' } }));
    expect(r).toEqual({ enviados: 1, pulados: 0, falhas: 1 });
  });

  it('Resend recusou ("falhou"): não avança', async () => {
    const t = montar({ devidas: [inscrita({ step: 'd3' })] });
    t.email.sendNewsletter.mockResolvedValueOnce('falhou');
    const r = await t.service.runScheduled(AGORA);
    expect(t.prisma.newsletterSubscriber.update).not.toHaveBeenCalled();
    expect(r).toEqual({ enviados: 0, pulados: 0, falhas: 1 });
  });
});
