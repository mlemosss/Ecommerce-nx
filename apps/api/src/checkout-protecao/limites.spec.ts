import { Logger } from '@nestjs/common';
import { lerLimites, LIMITES_PADRAO } from './limites';

describe('limites do checkout pela variável de ambiente', () => {
  beforeEach(() => jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined));
  afterEach(() => jest.restoreAllMocks());

  it('sem a variável, os de partida', () => {
    expect(lerLimites('')).toEqual(LIMITES_PADRAO);
  });

  it('troca só o que veio', () => {
    expect(lerLimites('{"recusasPorPessoa": 3}')).toEqual({ ...LIMITES_PADRAO, recusasPorPessoa: 3 });
  });

  // Zero em qualquer limite recusaria toda compra no cartão.
  it.each(['{"cartaoPorPessoa": 0}', '{"cartaoPorPessoa": "seis"}', '{quebrado', 'null', '[]'])(
    'valor que fecharia o checkout é ignorado: %s',
    (cru) => {
      expect(lerLimites(cru)).toEqual(LIMITES_PADRAO);
    }
  );
});
