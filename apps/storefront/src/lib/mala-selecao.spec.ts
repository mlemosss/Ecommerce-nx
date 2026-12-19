import type { Product } from './types';
import { selecaoInicial } from './mala-selecao';

const legging = {
  id: 'p1',
  name: 'Legging Energy',
  category: 'leggings',
  price: 169,
  images: [],
  colors: ['Fúcsia', 'Preto'],
  sizes: ['P', 'M', 'G'],
  variants: [
    { id: 'a', color: 'Fúcsia', size: 'P', stock: 2, price: 169 },
    { id: 'b', color: 'Preto', size: 'P', stock: 4, price: 169 },
    { id: 'c', color: 'Preto', size: 'M', stock: 3, price: 169 },
    { id: 'd', color: 'Preto', size: 'G', stock: 0, price: 169 },
  ],
} as unknown as Product;

describe('selecaoInicial', () => {
  it('"legging preta m" abre em Preto M, não em Preto P', () => {
    expect(selecaoInicial(legging, 'legging preta m')).toEqual({ color: 'Preto', size: 'M' });
  });

  it('tamanho esgotado: marca o que a consulta pediu e mostra o esgotado', () => {
    expect(selecaoInicial(legging, 'legging preta g')).toEqual({ color: 'Preto', size: 'G' });
  });

  it('tamanho que a peça não tem não é trocado por outro', () => {
    expect(selecaoInicial(legging, 'legging preta xg')).toEqual({ color: 'Preto', size: '' });
  });

  it('tamanho sem cor citada: só marca a cor se alguma tem estoque nele', () => {
    expect(selecaoInicial(legging, 'legging m')).toEqual({ color: 'Preto', size: 'M' });
    expect(selecaoInicial(legging, 'legging g')).toEqual({ color: '', size: 'G' });
  });

  it('só a cor: marca a cor e o primeiro tamanho dela com estoque', () => {
    expect(selecaoInicial(legging, 'legging preta')).toEqual({ color: 'Preto', size: 'P' });
  });

  it('sem cor nem tamanho na consulta mantém o padrão da loja', () => {
    expect(selecaoInicial(legging, 'legging')).toEqual({ color: 'Fúcsia', size: 'P' });
  });
});
