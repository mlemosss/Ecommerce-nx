import { precoAnterior } from '../src/lib/preco';
import { combinaComBusca } from '../src/lib/busca';

describe('precoAnterior', () => {
  it('não mostra nada quando o preço antigo é 0, nulo ou ausente', () => {
    expect(precoAnterior({ price: 209, compareAtPrice: 0 })).toBeNull();
    expect(precoAnterior({ price: 209, compareAtPrice: null })).toBeNull();
    expect(precoAnterior({ price: 209 })).toBeNull();
  });

  it('não mostra preço riscado que não é maior que o atual', () => {
    expect(precoAnterior({ price: 209, compareAtPrice: 209 })).toBeNull();
    expect(precoAnterior({ price: 209, compareAtPrice: 199 })).toBeNull();
  });

  it('mostra o preço antigo quando há desconto de verdade', () => {
    expect(precoAnterior({ price: 169, compareAtPrice: 199 })).toBe(199);
  });
});

describe('combinaComBusca', () => {
  const campos = ['Macacão URBAN', 'macacoes', 'Peça com compressão'];

  it('acha com ou sem acento e em qualquer caixa', () => {
    expect(combinaComBusca(campos, 'macacao')).toBe(true);
    expect(combinaComBusca(campos, 'MACACÃO')).toBe(true);
    expect(combinaComBusca(campos, '  compressao ')).toBe(true);
  });

  it('não acha o que não existe, nem com termo vazio', () => {
    expect(combinaComBusca(campos, 'legging')).toBe(false);
    expect(combinaComBusca(campos, '   ')).toBe(false);
  });
});
