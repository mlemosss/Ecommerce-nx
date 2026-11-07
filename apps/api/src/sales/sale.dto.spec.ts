import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateSaleDto } from './dto/sale.dto';

/**
 * Com `paymentLink: true` nada e debitado na criacao; uma quantidade fracionaria
 * geraria a cobranca e depois faria o `decrement` do webhook falhar para sempre.
 */
async function validar(quantity: number) {
  const dto = plainToInstance(CreateSaleDto, {
    paymentMethod: 'cartao',
    items: [{ productVariantId: 'v1', quantity }],
  });
  return validate(dto);
}

describe('CreateSaleDto — quantidade dos itens', () => {
  it('aceita quantidade inteira', async () => {
    expect(await validar(2)).toHaveLength(0);
  });

  it('recusa quantidade fracionaria, apontando items/quantity', async () => {
    const erros = await validar(2.5);

    expect(erros).toHaveLength(1);
    expect(erros[0].property).toBe('items');
    expect(erros[0].children?.[0].children?.[0].property).toBe('quantity');
    expect(erros[0].children?.[0].children?.[0].constraints).toHaveProperty('isInt');
  });

  it('recusa quantidade zero', async () => {
    const erros = await validar(0);

    expect(erros).toHaveLength(1);
    expect(erros[0].children?.[0].children?.[0].constraints).toHaveProperty('min');
  });
});
