import { DashboardService } from './dashboard.service';

/**
 * Despesa e pagamento avulso são datados por DIA ("2026-12-01" vira 00:00 UTC),
 * e o painel comparava com o início do dia em Brasília (03:00 UTC): o
 * lançamento de hoje não entrava em hoje, e o do dia 1º ficava fora do mês.
 */
function montar(despesas: { amount: number; date: Date }[]) {
  const vazio = { findMany: jest.fn(async () => []) };
  const porData = {
    findMany: jest.fn(async (args?: { where?: { date?: { gte: Date } } }) =>
      despesas.filter((d) => !args?.where?.date || d.date >= args.where.date.gte)
    ),
  };
  const prisma = {
    sale: vazio,
    order: vazio,
    customPayment: vazio,
    productVariant: vazio,
    expense: porData,
  };
  return new DashboardService(prisma as never);
}

describe('lançamentos datados por dia', () => {
  beforeEach(() => jest.useFakeTimers().setSystemTime(new Date('2026-12-01T15:00:00.000Z')));
  afterEach(() => jest.useRealTimers());

  it('o de hoje, no dia 1º, entra em hoje e no mês', async () => {
    const r = await montar([{ amount: 100, date: new Date('2026-12-01T00:00:00.000Z') }]).summary();

    expect(r.todayOut).toBe(100);
    expect(r.monthExpenses).toBe(100);
  });

  it('o de ontem não entra em hoje nem no mês novo', async () => {
    const r = await montar([{ amount: 100, date: new Date('2026-11-30T00:00:00.000Z') }]).summary();

    expect(r.todayOut).toBe(0);
    expect(r.monthExpenses).toBe(0);
  });

  it('registro antigo com hora vale pelo dia de Brasília', async () => {
    // 30/11 às 22h em Brasília.
    const r = await montar([{ amount: 100, date: new Date('2026-12-01T01:00:00.000Z') }]).summary();

    expect(r.todayOut).toBe(0);
    expect(r.monthExpenses).toBe(0);
  });
});
