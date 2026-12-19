import { BadRequestException } from '@nestjs/common';
import { ProductsService } from './products.service';

/**
 * Salvar o produto no admin não pode sair pela metade.
 *
 * Antes as variações (e o estoque de variação nova) eram gravadas primeiro, e
 * só depois o código era validado: um código inválido voltava 400 com as
 * variações já salvas. Agora a validação vem antes de qualquer escrita, e as
 * variações vão na mesma transação do update do produto.
 */
function montar() {
  const produtoAtualizado = { id: 'p1', images: '[]', imageMeta: '[]', variants: [] };
  const prisma = {
    product: {
      findUnique: jest.fn(async () => ({ images: '[]' })),
      update: jest.fn(() => 'op:product.update'),
    },
    productVariant: {
      findMany: jest.fn(async () => [
        { id: 'v1', color: 'Preto', size: 'M', _count: { saleItems: 0 } },
      ]),
      update: jest.fn(() => 'op:variant.update'),
      create: jest.fn(() => 'op:variant.create'),
      deleteMany: jest.fn(() => 'op:variant.deleteMany'),
    },
    $transaction: jest.fn(async (ops: unknown[]) => ops.map((op) => (op === 'op:product.update' ? produtoAtualizado : op))),
  };
  return { service: new ProductsService(prisma as never), prisma };
}

const VARIANTES = [
  { color: 'Preto', size: 'M', stock: 5 },
  { color: 'Preto', size: 'G', stock: 2 },
];

describe('ProductsService.update', () => {
  it('código inválido: 400 sem tocar em variação nem no produto', async () => {
    const t = montar();

    await expect(
      t.service.update('p1', { code: 'código com acento!', variants: VARIANTES } as never)
    ).rejects.toThrow(BadRequestException);

    expect(t.prisma.productVariant.findMany).not.toHaveBeenCalled();
    expect(t.prisma.productVariant.update).not.toHaveBeenCalled();
    expect(t.prisma.productVariant.create).not.toHaveBeenCalled();
    expect(t.prisma.$transaction).not.toHaveBeenCalled();
    expect(t.prisma.product.update).not.toHaveBeenCalled();
  });

  it('variações e produto vão numa transação só, com o produto por último', async () => {
    const t = montar();

    const r = await t.service.update('p1', { code: 'nx-014', variants: VARIANTES } as never);

    expect(t.prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(t.prisma.$transaction.mock.calls[0][0]).toEqual([
      'op:variant.update',
      'op:variant.create',
      'op:product.update',
    ]);
    expect(t.prisma.product.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ code: 'NX-014' }) })
    );
    expect(r).toMatchObject({ id: 'p1' });
  });

  it('sem variações no corpo: só o update do produto, sem transação', async () => {
    const t = montar();
    t.prisma.product.update.mockImplementation((() => Promise.resolve({ id: 'p1', images: '[]', variants: [] })) as never);

    const r = await t.service.update('p1', { name: 'Novo nome' } as never);

    expect(t.prisma.$transaction).not.toHaveBeenCalled();
    expect(r).toMatchObject({ id: 'p1' });
  });
});
