import { BadRequestException } from '@nestjs/common';
import { parseProductCode } from './product-code';

describe('parseProductCode', () => {
  it('grava na forma canônica: maiúsculas, espaço vira hífen', () => {
    expect(parseProductCode('nx-014')).toBe('NX-014');
    expect(parseProductCode('  nx 014 ')).toBe('NX-014');
  });

  it('vazio, nulo e indefinido significam "sem código"', () => {
    expect(parseProductCode('')).toBeNull();
    expect(parseProductCode('   ')).toBeNull();
    expect(parseProductCode(null)).toBeNull();
    expect(parseProductCode(undefined)).toBeNull();
  });

  it('recusa caractere fora de letra, número e hífen', () => {
    expect(() => parseProductCode('NX_014')).toThrow(BadRequestException);
    expect(() => parseProductCode('NX/014')).toThrow(BadRequestException);
  });

  it('recusa código com mais de 20 caracteres', () => {
    expect(() => parseProductCode('A'.repeat(21))).toThrow(BadRequestException);
    expect(parseProductCode('A'.repeat(20))).toBe('A'.repeat(20));
  });
});
