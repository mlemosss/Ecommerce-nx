import type { Product } from './types';
import { aplicarEstoque, buscarEstoque, PRAZO_ESTOQUE_MS, proximoIntervalo } from './estoque-ao-vivo';

const PRODUTO = {
  id: 'p1',
  slug: 'p1',
  name: 'Legging',
  category: 'leggings',
  price: 100,
  colors: ['Preto'],
  sizes: ['M'],
  description: '',
  gradient: ['#000', '#111'],
  variants: [
    { id: 'v1', color: 'Preto', size: 'M', stock: 5, price: 100 },
    { id: 'v2', color: 'Preto', size: 'G', stock: 2, price: 100 },
  ],
} as Product;

describe('aplicarEstoque', () => {
  it('troca o saldo das variações pelo que o servidor disse agora', () => {
    const [novo] = aplicarEstoque([PRODUTO], [{ id: 'v1', stock: 1 }]);

    expect(novo.variants?.map((v) => v.stock)).toEqual([1, 2]);
  });

  it('id desconhecido é ignorado e o original não é alterado', () => {
    const [novo] = aplicarEstoque([PRODUTO], [{ id: 'v999', stock: 0 }]);

    expect(novo.variants?.map((v) => v.stock)).toEqual([5, 2]);
    expect(PRODUTO.variants?.[0].stock).toBe(5);
  });
});

describe('proximoIntervalo', () => {
  it('fica entre 25 e 35 segundos', () => {
    for (let i = 0; i < 50; i++) {
      const ms = proximoIntervalo();
      expect(ms).toBeGreaterThanOrEqual(25_000);
      expect(ms).toBeLessThanOrEqual(35_000);
    }
  });
});

describe('buscarEstoque', () => {
  const fetchOriginal = global.fetch;

  function responde(corpo: unknown, ok = true) {
    global.fetch = jest.fn().mockResolvedValue({ ok, status: ok ? 200 : 500, json: async () => corpo }) as unknown as typeof fetch;
  }

  afterEach(() => {
    global.fetch = fetchOriginal;
    jest.useRealTimers();
  });

  it('devolve os itens e não pede no-store (a CDN guarda ~20 s)', async () => {
    responde([{ id: 'v1', stock: 3 }]);

    await expect(buscarEstoque()).resolves.toEqual([{ id: 'v1', stock: 3 }]);
    const opcoes = (global.fetch as jest.Mock).mock.calls[0][1];
    expect(opcoes.cache).toBeUndefined();
    expect(opcoes.signal).toBeDefined();
  });

  it('200 com corpo que não é lista vira falha (o hook mantém o último saldo)', async () => {
    responde({ erro: 'proxy' });

    await expect(buscarEstoque()).rejects.toThrow();
  });

  it('descarta itens com id ou saldo inválidos', async () => {
    responde([{ id: 'v1', stock: 2 }, { id: 7, stock: 1 }, { id: 'v2', stock: '3' }, null, { id: 'v3' }, { id: 'v4', stock: 0 }]);

    await expect(buscarEstoque()).resolves.toEqual([
      { id: 'v1', stock: 2 },
      { id: 'v4', stock: 0 },
    ]);
  });

  it('resposta que não chega é abortada no prazo', async () => {
    jest.useFakeTimers();
    global.fetch = jest.fn(
      (_url: string, opcoes: { signal: AbortSignal }) =>
        new Promise((_ok, falha) => {
          opcoes.signal.addEventListener('abort', () => falha(new Error('abortado')));
        })
    ) as unknown as typeof fetch;

    const pedido = buscarEstoque();
    jest.advanceTimersByTime(PRAZO_ESTOQUE_MS);

    await expect(pedido).rejects.toThrow('abortado');
  });
});
