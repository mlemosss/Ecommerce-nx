import { chaveDoCheckout, esquecerChaveDoCheckout } from '../src/lib/chave-do-checkout';

const compra = {
  customerEmail: 'teste@example.com',
  customerDocument: '52998224725',
  paymentMethod: 'cartao',
  zipCode: '01001000',
  number: '10',
  pickup: false,
  items: [{ productId: 'p1', size: 'M', color: 'Preto', quantity: 1 }],
};
const T0 = Date.parse('2026-12-08T15:00:00.000Z');
const minutos = (n: number) => T0 + n * 60 * 1000;

describe('chave que identifica a compra', () => {
  beforeEach(() => window.localStorage.clear());

  it('tentar de novo a mesma compra repete a chave', () => {
    const primeira = chaveDoCheckout(compra, T0);

    expect(chaveDoCheckout(compra, minutos(5))).toBe(primeira);
    expect(primeira).toMatch(/^[A-Za-z0-9-]{16,64}$/);
  });

  it('preço, frete e dados do cartão não mudam a chave', () => {
    const primeira = chaveDoCheckout({ ...compra, total: 150, shipping: 20 } as never, T0);
    const outra = { ...compra, total: 155, shipping: 25, installmentCount: 3 };

    expect(chaveDoCheckout(outra as never, minutos(1))).toBe(primeira);
  });

  it('mudar o carrinho ou a forma de pagamento gera outra', () => {
    const primeira = chaveDoCheckout(compra, T0);
    const maisUma = { ...compra, items: [{ ...compra.items[0], quantity: 2 }] };

    expect(chaveDoCheckout(maisUma, T0)).not.toBe(primeira);
    expect(chaveDoCheckout({ ...compra, paymentMethod: 'pix' }, T0)).not.toBe(primeira);
  });

  it('depois de meia hora é uma compra nova', () => {
    const primeira = chaveDoCheckout(compra, T0);

    expect(chaveDoCheckout(compra, minutos(31))).not.toBe(primeira);
  });

  it('compra concluída esquece a chave', () => {
    const primeira = chaveDoCheckout(compra, T0);
    esquecerChaveDoCheckout();

    expect(chaveDoCheckout(compra, T0)).not.toBe(primeira);
  });
});
