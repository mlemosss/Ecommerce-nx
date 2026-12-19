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
