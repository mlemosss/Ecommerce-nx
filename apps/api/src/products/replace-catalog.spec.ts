import { BadRequestException } from '@nestjs/common';
import { ProductsService } from './products.service';

/**
 * `replaceCatalog` apagava TODAS as vendas (`sale.deleteMany`) para poder
 * apagar os produtos, e sem devolver estoque. Historico de venda nao e dado
 * descartavel: agora a operacao recusa em vez de destruir.
 */
function montar(itensDeVenda: number) {
  const tx = {
    sale: { deleteMany: jest.fn(async () => ({})) },
    product: {
      deleteMany: jest.fn(async () => ({})),
      create: jest.fn(async () => ({ id: 'p1', variants: [] })),
    },
  };
  const prisma = {
    saleItem: { count: jest.fn(async () => itensDeVenda) },
    $transaction: jest.fn(async (fn: (t: unknown) => unknown) => fn(tx)),
  };
  return { service: new ProductsService(prisma as never), tx, prisma };
}

const DTO = { confirmDeleteAll: true, products: [] } as never;

describe('ProductsService.replaceCatalog', () => {
  it('recusa quando ha venda registrada, explica por que e nao apaga nada', async () => {
    const t = montar(3);

    const erro = t.service.replaceCatalog(DTO);

    await expect(erro).rejects.toThrow(BadRequestException);
    await expect(erro).rejects.toThrow(/3 item\(ns\) de venda/);
    await expect(erro).rejects.toThrow(/histórico/);
    await expect(erro).rejects.toThrow(/canceladas/);
    expect(t.prisma.$transaction).not.toHaveBeenCalled();
    expect(t.tx.product.deleteMany).not.toHaveBeenCalled();
  });

  it('sem vendas, substitui o catalogo e NUNCA apaga venda', async () => {
    const t = montar(0);

    await t.service.replaceCatalog(DTO);

    expect(t.tx.product.deleteMany).toHaveBeenCalledTimes(1);
    expect(t.tx.sale.deleteMany).not.toHaveBeenCalled();
  });

  it('continua exigindo a confirmacao explicita', async () => {
    const t = montar(0);

    await expect(
      t.service.replaceCatalog({ confirmDeleteAll: false, products: [] } as never)
    ).rejects.toThrow(/confirmDeleteAll/);
    expect(t.prisma.saleItem.count).not.toHaveBeenCalled();
  });
});
