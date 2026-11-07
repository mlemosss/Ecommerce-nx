import { BadRequestException, Logger } from '@nestjs/common';
import { debitStock, returnStock } from './sale-stock';

function montar(opcoes: { count?: number; variante?: object | null } = {}) {
  const updateMany = jest.fn(async () => ({ count: opcoes.count ?? 1 }));
  const update = jest.fn(async () => ({}));
  const findUnique = jest.fn(async () =>
    opcoes.variante === undefined
      ? { id: 'v1', stock: 1, color: 'Preto', size: 'M', product: { name: 'Top Alpha' } }
      : opcoes.variante
  );
  return { tx: { productVariant: { updateMany, update, findUnique } } as never, updateMany, update, findUnique };
}

const ITENS = [{ productVariantId: 'v1', quantity: 2 }];

describe('debitStock', () => {
  let logError: jest.SpyInstance;

  beforeEach(() => {
    logError = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    logError.mockRestore();
  });

  it('debita de forma atomica e condicional (nao le para depois gravar)', async () => {
    const t = montar();

    await debitStock(t.tx, ITENS, 'recusar');

    expect(t.updateMany).toHaveBeenCalledWith({
      where: { id: 'v1', stock: { gte: 2 } },
      data: { stock: { decrement: 2 } },
    });
    expect(t.update).not.toHaveBeenCalled();
  });

  it('recusar: estoque insuficiente interrompe e diz qual peca', async () => {
    const t = montar({ count: 0 });

    const erro = debitStock(t.tx, ITENS, 'recusar');

    await expect(erro).rejects.toThrow(BadRequestException);
    await expect(erro).rejects.toThrow(/Estoque insuficiente para Top Alpha \(Preto\/M\)/);
    expect(t.update).not.toHaveBeenCalled();
  });

  it('negativar: pagamento real nao se recusa, debita tudo e deixa o saldo negativo', async () => {
    const t = montar({ count: 0 });

    await debitStock(t.tx, ITENS, 'negativar');

    expect(t.update).toHaveBeenCalledWith({
      where: { id: 'v1' },
      data: { stock: { decrement: 2 } },
    });
    expect(logError).toHaveBeenCalledWith(expect.stringContaining('VENDA ACIMA DO ESTOQUE'));
  });

  it('negativar numa variacao que nao existe mais nao derruba nada', async () => {
    const t = montar({ count: 0, variante: null });

    await expect(debitStock(t.tx, ITENS, 'negativar')).resolves.toBeUndefined();
    expect(t.update).not.toHaveBeenCalled();
  });
});

describe('returnStock', () => {
  it('devolve somando a quantidade inteira', async () => {
    const t = montar();

    await returnStock(t.tx, ITENS);

    expect(t.update).toHaveBeenCalledWith({
      where: { id: 'v1' },
      data: { stock: { increment: 2 } },
    });
  });
});
