import React from 'react';
import { render } from '@testing-library/react';
import { OrderConfirmationClient } from '../src/app/pedido-confirmado/order-confirmation-client';

let mockQuery = '';
jest.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(mockQuery),
}));
jest.mock('../src/lib/cookie-consent', () => ({ getConsent: () => 'accepted' }));
jest.mock('../src/components/pix-payment', () => ({ PixPayment: () => null }));

const compras = () => (window.dataLayer ?? []).filter((e) => e.event === 'purchase');

describe('conversão de compra no Google', () => {
  beforeEach(() => {
    window.dataLayer = [];
  });

  it('Pix ou boleto ainda não pago não conta como venda', () => {
    mockQuery = 'pedido=NE100001&total=150';
    render(<OrderConfirmationClient />);

    expect(compras()).toHaveLength(0);
  });

  it('pedido pago conta', () => {
    mockQuery = 'pedido=NE100001&total=150&pago=1';
    render(<OrderConfirmationClient />);

    expect(compras()).toHaveLength(1);
  });
});
