import { ConflictException, NotFoundException } from '@nestjs/common';
import { ProductsService } from './products.service';

/**
 * O ajuste manual de estoque gravava o número ABSOLUTO que a lojista digitou.
 *
 * A tela carrega com 5. Uma venda entra e o banco vai a 4. A lojista recebe
 * 2 peças e digita 7 (5 + 2). Gravando absoluto, o banco vai a 7 — a venda
 * que acabou de entrar some do saldo e a loja anuncia uma peça que não existe.
 *
 * Agora o admin manda também o número que estava vendo (`expectedStock`), e o
 * servidor só grava se o banco ainda estiver nele.
 */
function montar(estoqueNoBanco: number | null) {
  const variante =
    estoqueNoBanco === null
      ? null
      : { id: 'v1', color: 'Preto', size: 'M', stock: estoqueNoBanco, product: { name: 'Legging' } };

  const prisma = {
    productVariant: {
      findUnique: jest.fn(async () => (variante ? { ...variante } : null)),
      // Simula o banco de verdade: o `where` condicional só casa se o saldo
      // atual for o esperado.
      updateMany: jest.fn(async ({ where, data }: { where: { id: string; stock?: number }; data: { stock: number } }) => {
        if (!variante || where.id !== variante.id) return { count: 0 };
        if (where.stock !== undefined && where.stock !== variante.stock) return { count: 0 };
        variante.stock = data.stock;
        return { count: 1 };
      }),
      update: jest.fn(async ({ data }: { data: { stock: number } }) => {
        if (variante) variante.stock = data.stock;
        return variante;
      }),
    },
  };
  return { service: new ProductsService(prisma as never), variante, prisma };
}

describe('ProductsService.updateVariantStock', () => {
  it('grava quando o banco ainda está no número que a lojista via', async () => {
    const t = montar(5);

    const r = await t.service.updateVariantStock('v1', { stock: 7, expectedStock: 5 });

    expect(t.variante!.stock).toBe(7);
    expect(r).toMatchObject({ id: 'v1', stock: 7 });
  });

  it('recusa com 409 quando uma venda mexeu no saldo depois da tela carregar, e não grava', async () => {
    const t = montar(4); // a tela mostrou 5; uma venda levou a 4

    const erro = t.service.updateVariantStock('v1', { stock: 7, expectedStock: 5 });

    await expect(erro).rejects.toThrow(ConflictException);
    await expect(erro).rejects.toThrow(/4/);
    expect(t.variante!.stock).toBe(4);
  });

  it('sem expectedStock (admin antigo durante o deploy) continua gravando', async () => {
    const t = montar(4);

    await t.service.updateVariantStock('v1', { stock: 9 });

    expect(t.variante!.stock).toBe(9);
  });

  it('variação inexistente continua dando 404', async () => {
    const t = montar(null);

    await expect(
      t.service.updateVariantStock('v1', { stock: 1, expectedStock: 0 })
    ).rejects.toThrow(NotFoundException);
  });
});
