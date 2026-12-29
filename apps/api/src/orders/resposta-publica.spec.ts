import { respostaPublicaDoPedido } from './resposta-publica';

/**
 * `POST /orders` é público e devolvia o pedido inteiro: custo de cada peça
 * (`unitCost`), CPF, token de avaliação e cookies do Meta — tudo visível no
 * DevTools de quem compra (ou de quem só monta a requisição).
 */
describe('resposta pública do pedido', () => {
  const pedidoCompleto = {
    id: 'ped-1',
    orderNumber: 'NX-1042',
    total: 189.9,
    status: 'aguardando_pagamento',
    customerDocument: '12345678900',
    reviewToken: 'segredo',
    metaFbp: 'fb.1.123',
    items: [{ productName: 'Legging', unitPrice: 189.9, unitCost: 52 }],
  };

  it('só sai o que a loja usa: id, número, total e status', () => {
    const r = respostaPublicaDoPedido({
      order: pedidoCompleto,
      paymentUrl: 'https://www.asaas.com/i/abc',
      paid: false,
      pix: null,
      paymentWarning: null,
    });
    expect(r).toEqual({
      order: { id: 'ped-1', orderNumber: 'NX-1042', total: 189.9, status: 'aguardando_pagamento' },
      paymentUrl: 'https://www.asaas.com/i/abc',
      paid: false,
      pix: null,
      paymentWarning: null,
      challengeUrl: null,
    });
    expect(JSON.stringify(r)).not.toMatch(/unitCost|12345678900|segredo|fb\.1/);
  });

  it('campos ausentes no resultado viram null/false, sem quebrar', () => {
    const r = respostaPublicaDoPedido({ order: pedidoCompleto });
    expect(r.paymentUrl).toBeNull();
    expect(r.paid).toBe(false);
    expect(r.pix).toBeNull();
    expect(r.paymentWarning).toBeNull();
  });
});
