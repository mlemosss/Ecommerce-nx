import { MetricsService } from './metrics.service';

describe('MetricsService.registrarLote', () => {
  it('regravar o mesmo lote substitui, não soma', async () => {
    const upsert = jest.fn(async () => ({}));
    const service = new MetricsService({ malaLote: { upsert } } as never);

    await service.registrarLote('mala-2026-12', 12, 38.5);

    expect(upsert).toHaveBeenCalledWith({
      where: { campanha: 'mala-2026-12' },
      create: { campanha: 'mala-2026-12', malas: 12, custoPorMala: 38.5 },
      update: { malas: 12, custoPorMala: 38.5 },
    });
  });
});

describe('MetricsService.resumo com a tabela de lotes ausente', () => {
  // O deploy da API pode chegar antes da migration rodada à mão. A tabela
  // faltando não pode derrubar o painel inteiro: só o bloco de lotes some.
  it('devolve o resumo com lotes vazio quando malaLote.findMany falha', async () => {
    const vazio = jest.fn(async () => []);
    const prisma = {
      pageView: { findMany: vazio },
      order: { findMany: vazio },
      adSpend: { findMany: vazio },
      malaLote: {
        findMany: jest.fn(async () => {
          throw new Error('The table `public.mala_lotes` does not exist');
        }),
      },
    };
    const service = new MetricsService(prisma as never);

    const r = await service.resumo({ dias: 7 });

    expect(r.lotes).toEqual([]);
    expect(r.pedidos).toBe(0);
  });

  it('arredonda os valores do lote em centavos', async () => {
    const prisma = {
      pageView: { findMany: jest.fn(async () => []) },
      order: {
        findMany: jest.fn(async () => [
          {
            createdAt: new Date(),
            total: 100,
            status: 'pago',
            utmSource: 'mala',
            utmMedium: 'qr',
            utmCampaign: ' Mala-2026-12 ',
            gclid: null,
            referrer: null,
          },
        ]),
      },
      adSpend: { findMany: jest.fn(async () => []) },
      malaLote: {
        findMany: jest.fn(async () => [{ campanha: 'mala-2026-12', malas: 3, custoPorMala: 10.1 }]),
      },
    };
    const service = new MetricsService(prisma as never);

    const [lote] = (await service.resumo({ dias: 1 })).lotes;

    // 3 × 10.1 em Float dá 30.299999…; 100 / 3 dá 33.333…
    expect(lote.pedidos).toBe(1);
    expect(lote.custoTotal).toBe(30.3);
    expect(lote.receitaMenosCusto).toBe(69.7);
    expect(lote.receitaPorMala).toBe(33.33);
  });
});
