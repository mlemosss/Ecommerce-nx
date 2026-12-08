import { EtiquetaService } from './etiqueta.service';

/**
 * Com frete grátis o checkout não cota, o pedido fica sem transportadora e a
 * etiqueta não saía pelo painel. Na emissão vale a mais barata cotada.
 */
describe('transportadora do pedido com frete grátis', () => {
  const pedido = {
    id: 'ped-1',
    zipCode: '01001000',
    subtotal: 350,
    items: [{ productId: 'p1', quantity: 2, unitPrice: 175 }],
  };

  function montar(options: { id: string; name: string; company: string; price: number }[]) {
    const prisma = {
      product: { findMany: jest.fn(async () => [{ id: 'p1', category: 'tops' }]) },
      order: { update: jest.fn(async () => ({})) },
    };
    const shipping = { quote: jest.fn(async () => ({ configured: true, options })) };
    const service = new EtiquetaService(
      prisma as never,
      {} as never,
      {} as never,
      shipping as never
    );
    return { service, prisma };
  }

  it('escolhe a mais barata e grava no pedido', async () => {
    const t = montar([
      { id: '2', name: 'SEDEX', company: 'Correios', price: 52 },
      { id: '1', name: 'PAC', company: 'Correios', price: 24 },
    ]);

    await expect(t.service['escolherTransportadora'](pedido as never)).resolves.toBe('1');
    expect(t.prisma.order.update).toHaveBeenCalledWith({
      where: { id: 'ped-1' },
      data: { shippingServiceId: '1', shippingServiceName: 'Correios PAC' },
    });
  });

  it('sem cotação, explica o que fazer', async () => {
    const t = montar([]);

    await expect(t.service['escolherTransportadora'](pedido as never)).rejects.toThrow(
      /Melhor Envio/
    );
  });
});
