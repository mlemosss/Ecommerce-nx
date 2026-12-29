import { act, render, screen } from '@testing-library/react';
import { esperarBanco } from '../../lib/protecao-do-checkout';
import { OrderConfirmationClient } from './order-confirmation-client';

const mockClearCart = jest.fn();
let mockEndereco = '';
jest.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(mockEndereco),
}));
jest.mock('../../lib/cart-context', () => ({
  useCart: () => ({ clearCart: mockClearCart, isLoaded: true }),
}));
jest.mock('../../components/purchase-event', () => ({ PurchaseEvent: () => null }));
jest.mock('../../components/pix-payment', () => ({ PixPayment: () => null }));

async function perguntar(resposta: { pago: boolean; cancelado?: boolean }) {
  global.fetch = jest
    .fn()
    .mockResolvedValue({ ok: true, json: async () => resposta }) as unknown as typeof fetch;
  render(<OrderConfirmationClient />);
  await act(async () => {
    await jest.advanceTimersByTimeAsync(5000);
  });
}

describe('volta do banco para a tela do pedido', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    mockClearCart.mockClear();
    window.localStorage.clear();
    esperarBanco('ped1');
    mockEndereco = 'pedido=NE1&id=ped1&total=100.00&banco=1';
  });
  afterEach(() => jest.useRealTimers());

  it('enquanto o banco não responde, pede para não pagar de novo e guarda o carrinho', async () => {
    await perguntar({ pago: false, cancelado: false });
    expect(screen.getByRole('status').textContent).toContain('Não pague de');
    expect(screen.getByRole('heading').textContent).toBe('Aguardando seu banco');
    expect(screen.queryByText('Tudo certo')).toBeNull();
    expect(mockClearCart).not.toHaveBeenCalled();
  });

  it('aprovado: confirma e esvazia o carrinho', async () => {
    await perguntar({ pago: true });
    expect(screen.getByText(/Seu banco aprovou a compra/)).toBeTruthy();
    expect(mockClearCart).toHaveBeenCalled();
  });

  it('a mesma página reaberta depois não apaga o carrinho novo', async () => {
    window.localStorage.clear();
    await perguntar({ pago: true });
    expect(screen.getByText(/Seu banco aprovou a compra/)).toBeTruthy();
    expect(mockClearCart).not.toHaveBeenCalled();
  });

  it('não aprovado: diz isso e mantém o carrinho para tentar de novo', async () => {
    await perguntar({ pago: false, cancelado: true });
    expect(screen.getByText(/Seu banco não confirmou a compra/)).toBeTruthy();
    expect(mockClearCart).not.toHaveBeenCalled();
  });

  it('Pix cancelado não ganha a tela do banco', async () => {
    mockEndereco = 'pedido=NE1&id=ped1&total=100.00';
    await perguntar({ pago: false, cancelado: true });
    expect(screen.queryByText(/Seu banco não confirmou/)).toBeNull();
  });
});
