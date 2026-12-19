import type { Product } from './types';
import {
  achaPorCodigo,
  buscarProdutos,
  chaveDoCodigo,
  rotuloDeEstoque,
  semAcento,
  sugerirCodigos,
} from './mala-busca';

function produto(
  nome: string,
  categoria: string,
  code: string | null,
  variants: { color: string; size: string; stock: number }[]
): Product {
  return {
    id: nome,
    slug: nome.toLowerCase().replace(/\s+/g, '-'),
    code,
    name: nome,
    category: categoria as Product['category'],
    price: 100,
    colors: [...new Set(variants.map((v) => v.color))],
    sizes: [...new Set(variants.map((v) => v.size))],
    description: '',
    gradient: ['#000', '#111'],
    variants: variants.map((v, i) => ({ id: `${nome}-${i}`, price: 100, ...v })),
  };
}

const LEGGING = produto('Legging Canelada', 'leggings', 'NX-014', [
  { color: 'Preto', size: 'P', stock: 3 },
  { color: 'Preto', size: 'M', stock: 1 },
  { color: 'Verde', size: 'M', stock: 0 },
]);
const TOP = produto('Top Marinho', 'tops', 'NX-021', [
  { color: 'Azul Marinho', size: 'P', stock: 2 },
]);
const SEM_CODIGO = produto('Short Flow', 'shorts', null, [{ color: 'Preto', size: 'G', stock: 5 }]);
const TODOS = [LEGGING, TOP, SEM_CODIGO];

describe('semAcento / chaveDoCodigo', () => {
  it('tira acento e caixa', () => {
    expect(semAcento('  CÂNELADA ')).toBe('canelada');
  });

  it('o código vira a mesma chave com hífen, espaço, caixa ou letra O no lugar do zero', () => {
    const chave = chaveDoCodigo('NX-014');
    expect(chaveDoCodigo('nx014')).toBe(chave);
    expect(chaveDoCodigo('NX 014')).toBe(chave);
    expect(chaveDoCodigo('nx-o14')).toBe(chave);
  });
});

describe('achaPorCodigo', () => {
  it('acha pelo código em qualquer formato digitado', () => {
    expect(achaPorCodigo(TODOS, 'nx014')).toBe(LEGGING);
    expect(achaPorCodigo(TODOS, 'NX 021')).toBe(TOP);
  });

  it('código que não existe não acha nada, e produto sem código nunca casa', () => {
    expect(achaPorCodigo(TODOS, 'NX-999')).toBeUndefined();
    expect(achaPorCodigo(TODOS, '')).toBeUndefined();
  });
});

describe('sugerirCodigos', () => {
  it('sugere os códigos mais próximos, o mais próximo primeiro', () => {
    const sugestoes = sugerirCodigos(TODOS, 'NX-041');
    expect(sugestoes.map((p) => p.code)).toEqual(['NX-021', 'NX-014']);
  });

  it('não sugere códigos distantes', () => {
    expect(sugerirCodigos(TODOS, 'ZZZ-999')).toEqual([]);
  });
});

describe('buscarProdutos', () => {
  it('consulta vazia não devolve nada', () => {
    expect(buscarProdutos(TODOS, '   ')).toEqual([]);
  });

  it('acha por nome, sem acento e sem diferenciar caixa', () => {
    expect(buscarProdutos(TODOS, 'cânelada')).toEqual([LEGGING]);
  });

  it('acha por código solto e por código com espaço', () => {
    expect(buscarProdutos(TODOS, 'nx014')).toEqual([LEGGING]);
    expect(buscarProdutos(TODOS, 'NX 014')).toEqual([LEGGING]);
  });

  it('cor casa em qualquer gênero e plural', () => {
    expect(buscarProdutos(TODOS, 'preta')).toEqual([LEGGING, SEM_CODIGO]);
    expect(buscarProdutos(TODOS, 'pretos')).toEqual([LEGGING, SEM_CODIGO]);
  });

  it('todos os termos precisam casar', () => {
    expect(buscarProdutos(TODOS, 'legging preta')).toEqual([LEGGING]);
    expect(buscarProdutos(TODOS, 'legging azul')).toEqual([]);
  });

  it('tamanho só casa exato: "m" não casa com "Marinho"', () => {
    expect(buscarProdutos(TODOS, 'm')).toEqual([LEGGING]);
    expect(buscarProdutos(TODOS, 'top m')).toEqual([]);
    expect(buscarProdutos(TODOS, 'top p')).toEqual([TOP]);
  });

  it('categoria também é buscável', () => {
    expect(buscarProdutos(TODOS, 'shorts')).toEqual([SEM_CODIGO]);
  });
});

describe('rotuloDeEstoque', () => {
  it('esgotado, última unidade e quantidade', () => {
    expect(rotuloDeEstoque(0)).toBe('esgotado');
    expect(rotuloDeEstoque(-2)).toBe('esgotado');
    expect(rotuloDeEstoque(1)).toBe('última unidade');
    expect(rotuloDeEstoque(4)).toBe('4 disponíveis');
  });
});
