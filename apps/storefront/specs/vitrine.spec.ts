import { descontoPercentual } from '../src/lib/preco';
import { corUnica, paraVitrine } from '../src/lib/vitrine';

describe('descontoPercentual', () => {
  it('arredonda para baixo, para não anunciar mais do que o desconto real', () => {
    expect(descontoPercentual({ price: 109, compareAtPrice: 139 })).toBe(21);
    expect(descontoPercentual({ price: 129, compareAtPrice: 159 })).toBe(18);
  });

  it('não perde um ponto por erro de ponto flutuante', () => {
    expect(descontoPercentual({ price: 80, compareAtPrice: 100 })).toBe(20);
  });

  it('é nulo sem desconto', () => {
    expect(descontoPercentual({ price: 209, compareAtPrice: 0 })).toBeNull();
    expect(descontoPercentual({ price: 209 })).toBeNull();
  });
});

describe('paraVitrine', () => {
  it('deixa peça masculina fora da vitrine da home', () => {
    const pecas = [
      { name: 'CAMISETA FLOW', description: 'A Camiseta Masculina FLOW' },
      { name: 'REGATA FLOW', description: 'Tecido leve' },
    ];
    expect(paraVitrine(pecas).map((p) => p.name)).toEqual(['REGATA FLOW']);
  });
});

describe('corUnica', () => {
  it('devolve a cor da peça de uma cor só, mesmo repetida no cadastro', () => {
    expect(corUnica(['PRETO', 'PRETO '])).toBe('PRETO');
    expect(corUnica(['Azul marinho brilho'])).toBe('Azul marinho brilho');
  });

  it('é nulo com várias cores ou nenhuma', () => {
    expect(corUnica(['Preto', 'Capuccino'])).toBeNull();
    expect(corUnica([])).toBeNull();
  });
});
