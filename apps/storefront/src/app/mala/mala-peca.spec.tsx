import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Product } from '../../lib/types';
import { MalaPeca } from './mala-peca';

const mockAddItem = jest.fn();
jest.mock('../../lib/cart-context', () => ({ useCart: () => ({ addItem: mockAddItem }) }));
jest.mock('../../lib/pixel', () => ({ trackAddToCart: jest.fn() }));
jest.mock('../../components/stock-alert-form', () => ({ StockAlertForm: () => <p>form avise-me</p> }));

const produto = {
  id: 'p1',
  slug: 'legging',
  name: 'Legging Runner',
  category: 'leggings',
  price: 209,
  images: [],
  colors: ['Preto'],
  sizes: ['P', 'M'],
  code: 'NX-002',
  variants: [
    { id: 'v1', color: 'Preto', size: 'P', stock: 3, price: 209 },
    { id: 'v2', color: 'Preto', size: 'M', stock: 0, price: 209 },
  ],
} as unknown as Product;

describe('MalaPeca', () => {
  beforeEach(() => mockAddItem.mockClear());

  it('na etiqueta nada vem marcado e o botão fica travado até escolher cor e tamanho', () => {
    render(<MalaPeca produto={produto} reconferir={async () => []} confirmarEtiqueta />);
    expect(document.querySelectorAll('[aria-pressed="true"]').length).toBe(0);
    const travado = screen.getByRole('button', { name: 'Marque a cor e o tamanho da etiqueta' });
    expect((travado as HTMLButtonElement).disabled).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'Preto' }));
    fireEvent.click(screen.getByRole('button', { name: /^P, 3 disponíveis/ }));
    expect(screen.getByRole('button', { name: 'Adicionar ao carrinho' })).toBeTruthy();
  });

  it('toque duplo adiciona uma vez só', async () => {
    let liberar: (v: { id: string; stock: number }[]) => void = () => undefined;
    const reconferir = () => new Promise<{ id: string; stock: number }[]>((r) => (liberar = r));
    render(<MalaPeca produto={produto} reconferir={reconferir} confirmarEtiqueta />);
    fireEvent.click(screen.getByRole('button', { name: 'Preto' }));
    fireEvent.click(screen.getByRole('button', { name: /^P, 3 disponíveis/ }));
    const add = screen.getByRole('button', { name: 'Adicionar ao carrinho' });
    fireEvent.click(add);
    fireEvent.click(add);
    await act(async () => liberar([{ id: 'v1', stock: 3 }]));
    await waitFor(() => expect(mockAddItem).toHaveBeenCalledTimes(1));
  });

  it('se o servidor zerou a peça, avisa e não adiciona', async () => {
    render(
      <MalaPeca produto={produto} reconferir={async () => [{ id: 'v1', stock: 0 }]} confirmarEtiqueta />
    );
    fireEvent.click(screen.getByRole('button', { name: 'Preto' }));
    fireEvent.click(screen.getByRole('button', { name: /^P, 3 disponíveis/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Adicionar ao carrinho' }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('Acabou agora'));
    expect(mockAddItem).not.toHaveBeenCalled();
  });
});
