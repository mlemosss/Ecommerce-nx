import { abandonedCartTemplate, backInStockTemplate, orderConfirmedTemplate, stockAlertWelcomeTemplate } from './email-templates';

/**
 * Carrinho abandonado e avise-me são formulários públicos: quem envia escolhe
 * o nome, o e-mail de destino, o nome da peça, a cor e o tamanho. Sem escape,
 * dava para mandar um link de phishing para qualquer endereço, saindo do
 * domínio da loja.
 */
const URL = 'https://www.noexcusenx.com.br';
const ISCA = '<a href="https://golpe.example">Clique aqui</a>';

describe('texto de fora é escapado nos e-mails', () => {
  it('carrinho abandonado: nome e itens', () => {
    const t = abandonedCartTemplate('NO EXCUSE', URL, {
      id: 'c1',
      name: ISCA,
      total: 10,
      itemsJson: JSON.stringify([{ productName: ISCA, color: ISCA, size: ISCA, quantity: 1, unitPrice: 10 }]),
    });
    expect(t.html).not.toContain('<a href="https://golpe.example">');
    expect(t.html).toContain('&lt;a href=');
  });

  it('avise-me: cor e tamanho', () => {
    const t = stockAlertWelcomeTemplate('NO EXCUSE', URL, {
      productName: 'Legging',
      color: ISCA,
      size: ISCA,
      outras: [],
      coupon: null,
    });
    expect(t.html).not.toContain('<a href="https://golpe.example">');
    const r = backInStockTemplate('NO EXCUSE', URL, { productName: 'Legging', slug: 'legging', color: ISCA, size: ISCA });
    expect(r.html).not.toContain('<a href="https://golpe.example">');
  });

  it('pedido: nome da cliente', () => {
    const t = orderConfirmedTemplate('NO EXCUSE', URL, {
      orderNumber: 'NX-1',
      customerName: ISCA,
      total: 10,
      subtotal: 10,
      shipping: 0,
      items: [],
    });
    expect(t.html).not.toContain('<a href="https://golpe.example">');
  });
});
