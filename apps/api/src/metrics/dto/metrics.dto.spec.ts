import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { RegistrarLoteDto } from './metrics.dto';

/** Campos com erro para um corpo de lote; vazio quando o corpo é aceito. */
async function errosDoLote(corpo: Record<string, unknown>) {
  const dto = plainToInstance(RegistrarLoteDto, {
    campanha: 'mala-2026-12',
    malas: 12,
    custoPorMala: 38.5,
    ...corpo,
  });
  return (await validate(dto)).map((e) => e.property);
}

describe('RegistrarLoteDto', () => {
  it('aceita um lote normal', async () => {
    expect(await errosDoLote({})).toEqual([]);
  });

  // A campanha tem que bater com a `utm_campaign` do QR, que é minúscula:
  // aceitar maiúscula ou espaço criaria um lote que nunca junta com pedido.
  it.each(['Mala-2026-12', 'mala 2026', '', 'a'.repeat(61)])('recusa a campanha %p', async (campanha) => {
    expect(await errosDoLote({ campanha })).toEqual(['campanha']);
  });

  it('malas: inteiro, entre 0 e 10000', async () => {
    expect(await errosDoLote({ malas: 1.5 })).toEqual(['malas']);
    expect(await errosDoLote({ malas: -1 })).toEqual(['malas']);
    expect(await errosDoLote({ malas: 10001 })).toEqual(['malas']);
    expect(await errosDoLote({ malas: 0 })).toEqual([]);
  });

  it('custoPorMala: no máximo centavos, entre 0 e 10000', async () => {
    expect(await errosDoLote({ custoPorMala: 38.555 })).toEqual(['custoPorMala']);
    expect(await errosDoLote({ custoPorMala: -1 })).toEqual(['custoPorMala']);
    expect(await errosDoLote({ custoPorMala: 10000.01 })).toEqual(['custoPorMala']);
  });
});
