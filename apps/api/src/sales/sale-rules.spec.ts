import { BadRequestException } from '@nestjs/common';
import {
  parseSaleStatuses,
  saleHoldsStock,
  saleIdFromReference,
  saleReference,
  stockMoveFor,
  validateSaleRequest,
} from './sale-rules';

describe('saleHoldsStock', () => {
  it('concluida e conta_aberta seguram estoque (no fiado a peca ja saiu)', () => {
    expect(saleHoldsStock('concluida')).toBe(true);
    expect(saleHoldsStock('conta_aberta')).toBe(true);
  });

  it('aguardando_pagamento e cancelada nao seguram', () => {
    expect(saleHoldsStock('aguardando_pagamento')).toBe(false);
    expect(saleHoldsStock('cancelada')).toBe(false);
  });
});

describe('stockMoveFor', () => {
  it.each([
    ['aguardando_pagamento', 'concluida', 'debitar'],
    ['cancelada', 'concluida', 'debitar'],
    ['cancelada', 'conta_aberta', 'debitar'],
    ['concluida', 'cancelada', 'devolver'],
    ['conta_aberta', 'cancelada', 'devolver'],
    ['concluida', 'aguardando_pagamento', 'devolver'],
    ['conta_aberta', 'concluida', null],
    ['concluida', 'conta_aberta', null],
    ['aguardando_pagamento', 'cancelada', null],
    ['concluida', 'concluida', null],
  ])('%s -> %s = %s', (de, para, esperado) => {
    expect(stockMoveFor(de, para)).toBe(esperado);
  });
});

describe('referencia do Asaas', () => {
  it('prefixa o id da venda e le de volta', () => {
    expect(saleReference('abc123')).toBe('sale:abc123');
    expect(saleIdFromReference('sale:abc123')).toBe('abc123');
  });

  it('referencia de pedido (sem prefixo), vazia ou nula nao e de venda', () => {
    expect(saleIdFromReference('cmabc999')).toBeNull();
    expect(saleIdFromReference('')).toBeNull();
    expect(saleIdFromReference(null)).toBeNull();
    expect(saleIdFromReference(undefined)).toBeNull();
    expect(saleIdFromReference('sale:')).toBeNull();
  });
});

describe('parseSaleStatuses', () => {
  it('le lista separada por virgula e ignora o que nao e status', () => {
    expect(parseSaleStatuses('concluida, conta_aberta ,xpto')).toEqual(['concluida', 'conta_aberta']);
  });

  it('ausente ou so lixo vira lista vazia', () => {
    expect(parseSaleStatuses(undefined)).toEqual([]);
    expect(parseSaleStatuses('xpto')).toEqual([]);
  });
});

describe('validateSaleRequest', () => {
  const base = { paymentMethod: 'pix' };

  it('"OK - pago" so com itens: nome e cliente sao opcionais', () => {
    expect(validateSaleRequest(base)).toEqual({
      link: false,
      customerName: null,
      documentDigits: null,
      status: 'concluida',
    });
  });

  it('guarda o nome sem espacos nas pontas', () => {
    expect(validateSaleRequest({ ...base, customerName: '  Maria Souza ' }).customerName).toBe('Maria Souza');
  });

  it('conta em aberto exige cliente vinculado (regra que so existia no front)', () => {
    expect(() => validateSaleRequest({ ...base, status: 'conta_aberta' })).toThrow(
      /Selecione um cliente/
    );
    expect(validateSaleRequest({ ...base, status: 'conta_aberta', customerId: 'c1' }).status).toBe(
      'conta_aberta'
    );
  });

  describe('link de pagamento', () => {
    const link = { paymentMethod: 'cartao', paymentLink: true, customerName: 'Maria', customerDocument: '123.456.789-09' };

    it('valido: aguarda pagamento e guarda so os digitos do CPF', () => {
      expect(validateSaleRequest(link)).toEqual({
        link: true,
        customerName: 'Maria',
        documentDigits: '12345678909',
        status: 'aguardando_pagamento',
      });
    });

    it('sem CPF, a mensagem explica que o Asaas exige', () => {
      const erro = () => validateSaleRequest({ ...link, customerDocument: undefined });
      expect(erro).toThrow(BadRequestException);
      expect(erro).toThrow(/CPF/);
      expect(erro).toThrow(/Asaas/);
    });

    it('CPF curto demais e recusado', () => {
      expect(() => validateSaleRequest({ ...link, customerDocument: '123' })).toThrow(/CPF/);
    });

    it('aceita CNPJ (14 digitos)', () => {
      expect(validateSaleRequest({ ...link, customerDocument: '12.345.678/0001-95' }).documentDigits).toBe(
        '12345678000195'
      );
    });

    it('sem nome e recusado', () => {
      expect(() => validateSaleRequest({ ...link, customerName: '   ' })).toThrow(/nome da cliente/);
    });

    it('so para cartao', () => {
      expect(() => validateSaleRequest({ ...link, paymentMethod: 'pix' })).toThrow(/cartão/);
    });

    it('nao combina com conta em aberto', () => {
      expect(() => validateSaleRequest({ ...link, status: 'conta_aberta', customerId: 'c1' })).toThrow(
        /conta em aberto/
      );
    });
  });
});
