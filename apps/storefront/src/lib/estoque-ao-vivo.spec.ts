import type { Product } from './types';
import { aplicarEstoque, proximoIntervalo } from './estoque-ao-vivo';

const PRODUTO = {
  id: 'p1',
  slug: 'p1',
  name: 'Legging',
  category: 'leggings',
  price: 100,
  colors: ['Preto'],
  sizes: ['M'],
  description: '',
  gradient: ['#000', '#111'],
  variants: [
    { id: 'v1', color: 'Preto', size: 'M', stock: 5, price: 100 },
    { id: 'v2', color: 'Preto', size: 'G', stock: 2, price: 100 },
  ],
} as Product;

describe('aplicarEstoque', () => {
  it('troca o saldo das variações pelo que o servidor disse agora', () => {
    const [novo] = aplicarEstoque([PRODUTO], [{ id: 'v1', stock: 1 }]);

    expect(novo.variants?.map((v) => v.stock)).toEqual([1, 2]);
  });

  it('id desconhecido é ignorado e o original não é alterado', () => {
    const [novo] = aplicarEstoque([PRODUTO], [{ id: 'v999', stock: 0 }]);

    expect(novo.variants?.map((v) => v.stock)).toEqual([5, 2]);
    expect(PRODUTO.variants?.[0].stock).toBe(5);
  });
});

describe('proximoIntervalo', () => {
  it('fica entre 25 e 35 segundos', () => {
    for (let i = 0; i < 50; i++) {
      const ms = proximoIntervalo();
      expect(ms).toBeGreaterThanOrEqual(25_000);
      expect(ms).toBeLessThanOrEqual(35_000);
    }
  });
});
