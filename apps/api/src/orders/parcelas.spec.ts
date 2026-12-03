import { BadRequestException } from '@nestjs/common';
import { resolverParcelas } from './parcelas';

/**
 * O DTO aceitava qualquer `installmentCount >= 1`, e a API nunca lia o
 * `maxInstallments` das Configurações. A loja anuncia 3x; um POST /orders à mão
 * pedia 12x sem juros e o Asaas obedecia — a lojista recebia em 12 vezes e
 * pagava a taxa de 12 vezes.
 */
describe('resolverParcelas', () => {
  it('sem parcelamento pedido, é 1', () => {
    expect(resolverParcelas(undefined, 'cartao', 3)).toBe(1);
  });

  it('dentro do teto, passa', () => {
    expect(resolverParcelas(3, 'cartao', 3)).toBe(3);
  });

  it('acima do teto das Configurações, recusa e diz o teto', () => {
    expect(() => resolverParcelas(12, 'cartao', 3)).toThrow(BadRequestException);
    expect(() => resolverParcelas(12, 'cartao', 3)).toThrow(/3x/);
  });

  it('parcela quebrada não passa', () => {
    expect(() => resolverParcelas(2.5, 'cartao', 3)).toThrow(BadRequestException);
  });

  it('Pix e boleto não parcelam: o pedido de parcelas é ignorado', () => {
    expect(resolverParcelas(3, 'pix', 3)).toBe(1);
    expect(resolverParcelas(3, 'boleto', 3)).toBe(1);
  });

  it('sem Configurações legíveis, o teto é o padrão de fábrica (3)', () => {
    expect(resolverParcelas(3, 'cartao', undefined)).toBe(3);
    expect(() => resolverParcelas(4, 'cartao', undefined)).toThrow(BadRequestException);
  });
});
