import { DashboardService } from './dashboard.service';

/**
 * O painel corta "hoje" e "este mês" no fuso do SERVIDOR, e o servidor é a
 * Vercel: UTC. Meia-noite UTC são 21h em São Paulo.
 *
 * Os testes fixam o relógio em instantes das três horas problemáticas e
 * conferem o corte — de propósito sem mexer na variável TZ do processo: o corte
 * tem que dar no mesmo lugar rodando em UTC na Vercel ou no horário de Brasília
 * nesta máquina.
 */

interface PedidoFalso {
  total: number;
  shipping: number;
  createdAt: Date;
  items: unknown[];
}

function montar(pedidos: PedidoFalso[] = []) {
  const orderFindMany = jest.fn(async (args?: { where?: Record<string, never> }) => {
    const where = (args?.where ?? {}) as {
      status?: { in?: string[] } | string;
      createdAt?: { gte: Date };
    };
    // O terceiro `findMany` de order é o de pedidos aguardando pagamento.
    if (where.status === 'aguardando_pagamento') return [];
    const desde = where.createdAt?.gte;
    return desde ? pedidos.filter((p) => p.createdAt >= desde) : pedidos;
  });

  const prisma = {
    sale: { findMany: jest.fn(async () => []) },
    expense: { findMany: jest.fn(async () => []) },
    customPayment: { findMany: jest.fn(async () => []) },
    order: { findMany: orderFindMany },
    productVariant: { findMany: jest.fn(async () => []) },
  };

  return { service: new DashboardService(prisma as never), prisma, orderFindMany };
}

/** O `createdAt: { gte: ... }` que o serviço montou — ou seja, o início do mês. */
function inicioDoMes(orderFindMany: jest.Mock): Date {
  for (const [args] of orderFindMany.mock.calls) {
    const gte = (args as { where?: { createdAt?: { gte?: Date } } })?.where?.createdAt?.gte;
    if (gte) return gte;
  }
  throw new Error('nenhuma consulta recortou por data');
}

function emUtc(iso: string): Date {
  return new Date(iso);
}

afterEach(() => {
  jest.useRealTimers();
});

describe('recorte do mês no fuso da loja', () => {
  it('às 23h de 31/10 em São Paulo, o mês corrente ainda é outubro', async () => {
    // 01/11 02:00 UTC = 31/10 23:00 em São Paulo.
    jest.useFakeTimers({ now: emUtc('2026-11-01T02:00:00.000Z') });
    const t = montar();

    await t.service.summary();

    // Era 01/11 00:00 UTC: as vendas de outubro inteiro saíam da conta três
    // horas antes do mês virar. O faturamento do mês zerava às 21h do dia 31.
    expect(inicioDoMes(t.orderFindMany)).toEqual(emUtc('2026-10-01T03:00:00.000Z'));
  });

  it('às 10h de 01/11 em São Paulo, o mês corrente é novembro', async () => {
    jest.useFakeTimers({ now: emUtc('2026-11-01T13:00:00.000Z') });
    const t = montar();

    await t.service.summary();

    expect(inicioDoMes(t.orderFindMany)).toEqual(emUtc('2026-11-01T03:00:00.000Z'));
  });
});

describe('recorte do dia no fuso da loja', () => {
  const pedido = (iso: string, total = 100): PedidoFalso => ({
    total,
    shipping: 0,
    createdAt: emUtc(iso),
    items: [],
  });

  it('às 22h, as entradas do dia incluem o que foi vendido de manhã', async () => {
    // 28/11 01:00 UTC = 27/11 22:00 em São Paulo.
    jest.useFakeTimers({ now: emUtc('2026-11-28T01:00:00.000Z') });
    // Venda das 15h do dia 27 em São Paulo.
    const t = montar([pedido('2026-11-27T18:00:00.000Z', 250)]);

    const resumo = await t.service.summary();

    // O corte antigo era 28/11 00:00 UTC — depois desta venda. A lojista
    // fechava o caixa às 22h vendo "entradas de hoje: R$ 0".
    expect(resumo.todayIn).toBe(250);
  });

  it('a venda de ontem à noite não entra nas entradas de hoje', async () => {
    // 28/11 23:30 UTC = 28/11 20:30 em São Paulo.
    jest.useFakeTimers({ now: emUtc('2026-11-28T23:30:00.000Z') });
    // 28/11 02:00 UTC = 27/11 23:00 em São Paulo: ontem, para quem está na loja.
    const t = montar([pedido('2026-11-28T02:00:00.000Z', 300)]);

    const resumo = await t.service.summary();

    expect(resumo.todayIn).toBe(0);
  });

  it('a venda de hoje à tarde entra', async () => {
    jest.useFakeTimers({ now: emUtc('2026-11-28T23:30:00.000Z') });
    const t = montar([pedido('2026-11-28T15:00:00.000Z', 300)]);

    const resumo = await t.service.summary();

    expect(resumo.todayIn).toBe(300);
  });
});

describe('frete não é margem', () => {
  it('sai do lucro bruto e fica visível à parte', async () => {
    jest.useFakeTimers({ now: emUtc('2026-11-15T15:00:00.000Z') });
    // Peça de R$ 90 + R$ 20 de frete. Sem custo cadastrado, o CMV é 0.
    const t = montar([
      { total: 110, shipping: 20, createdAt: emUtc('2026-11-10T15:00:00.000Z'), items: [] },
    ]);

    const resumo = await t.service.summary();

    // Faturamento segue bruto, com o frete: é o que casa com a nota.
    expect(resumo.monthRevenue).toBe(110);
    expect(resumo.monthShipping).toBe(20);
    // O lucro bruto, não: os R$ 20 entram e saem para a transportadora. Antes o
    // pedido aparecia R$ 20 mais lucrativo do que foi.
    expect(resumo.grossProfit).toBe(90);
  });

  it('retirada não mexe na conta', async () => {
    jest.useFakeTimers({ now: emUtc('2026-11-15T15:00:00.000Z') });
    const t = montar([
      { total: 90, shipping: 0, createdAt: emUtc('2026-11-10T15:00:00.000Z'), items: [] },
    ]);

    const resumo = await t.service.summary();

    expect(resumo.monthShipping).toBe(0);
    expect(resumo.grossProfit).toBe(90);
  });

  it('o caixa continua contando o frete — o dinheiro entrou de verdade', async () => {
    jest.useFakeTimers({ now: emUtc('2026-11-15T15:00:00.000Z') });
    const t = montar([
      { total: 110, shipping: 20, createdAt: emUtc('2026-11-15T15:00:00.000Z'), items: [] },
    ]);

    const resumo = await t.service.summary();

    expect(resumo.cashBalance).toBe(110);
    expect(resumo.todayIn).toBe(110);
  });
});
