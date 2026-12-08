import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

/**
 * O fuso em que a loja vive.
 *
 * `setHours(0,0,0,0)` e `new Date(ano, mes, 1)` cortam o dia no fuso do
 * SERVIDOR, e o servidor é a Vercel: UTC. Meia-noite UTC são 21h em São Paulo.
 * O efeito, todo santo dia, entre 21h e meia-noite: a venda das 21h30 entrava
 * no dia seguinte, e "entradas de hoje" às 22h mostrava o dia recomeçado — a
 * lojista fechava o caixa vendo quase zero. Na virada do mês era pior: as
 * vendas das últimas três horas do dia 31 caíam no mês novo, e tanto o
 * faturamento do mês que fecha quanto o do que abre saíam errados. É o número
 * que ia para o Google Ads decidir orçamento.
 */
const FUSO_DA_LOJA = 'America/Sao_Paulo';

/**
 * Quanto o relógio de São Paulo está à frente do UTC, em milissegundos, no
 * instante dado. Hoje é sempre -3h; fica calculado em vez de fixo porque
 * horário de verão já existiu no Brasil e pode voltar.
 */
function deslocamentoDaLoja(date: Date): number {
  const partes = new Intl.DateTimeFormat('en-US', {
    timeZone: FUSO_DA_LOJA,
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
    hour12: false,
  }).formatToParts(date);

  const parte = (tipo: string) => Number(partes.find((p) => p.type === tipo)?.value);
  // `hour12: false` devolve 24 em vez de 0 à meia-noite em algumas versões do
  // ICU; `% 24` resolve nas duas.
  const comoSeFosseUtc = Date.UTC(
    parte('year'),
    parte('month') - 1,
    parte('day'),
    parte('hour') % 24,
    parte('minute'),
    parte('second')
  );
  // Os milissegundos não aparecem nas partes, e por isso o deslocamento é
  // arredondado ao segundo. Para cortar dia e mês, isso não muda nada.
  return comoSeFosseUtc - Math.floor(date.getTime() / 1000) * 1000;
}

/** As partes do calendário como quem está em São Paulo as lê. */
function calendarioDaLoja(date: Date): { ano: number; mes: number; dia: number } {
  const partes = new Intl.DateTimeFormat('en-CA', {
    timeZone: FUSO_DA_LOJA,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const parte = (tipo: string) => Number(partes.find((p) => p.type === tipo)?.value);
  return { ano: parte('year'), mes: parte('month'), dia: parte('day') };
}

/** O instante em que o dia de hoje começou para quem está na loja. */
function startOfDay(date: Date): Date {
  const { ano, mes, dia } = calendarioDaLoja(date);
  return new Date(Date.UTC(ano, mes - 1, dia) - deslocamentoDaLoja(date));
}

/** O instante em que o mês corrente começou para quem está na loja. */
function startOfMonth(date: Date): Date {
  const { ano, mes } = calendarioDaLoja(date);
  return new Date(Date.UTC(ano, mes - 1, 1) - deslocamentoDaLoja(date));
}

/**
 * O dia de um lançamento (despesa, pagamento avulso), como 00:00 UTC.
 *
 * Eles são datados por dia e gravados à meia-noite UTC; comparar isso com o
 * início do dia em Brasília (03:00 UTC) jogava o lançamento de hoje para
 * ontem. Registro antigo com hora vale pelo dia em que era na loja.
 */
function diaDoLancamento(date: Date): Date {
  if (date.getTime() % 86_400_000 === 0) return date;
  return diaDeHoje(date);
}

/** O dia do calendário da loja, no mesmo formato dos lançamentos. */
function diaDeHoje(date: Date): Date {
  const { ano, mes, dia } = calendarioDaLoja(date);
  return new Date(Date.UTC(ano, mes - 1, dia));
}

/**
 * Status de pedido do site que ja viraram dinheiro.
 *
 * Os mesmos que seguram estoque em OrdersService: pago e enviado. Cancelado
 * e aguardando pagamento nao entram no faturamento - um nao aconteceu, o
 * outro ainda nao.
 */
const PAID_ORDER_STATUSES = ['pago', 'enviado'];

@Injectable()
export class DashboardService {
  constructor(private readonly prisma: PrismaService) {}

  async summary() {
    const now = new Date();
    const todayStart = startOfDay(now);
    const monthStart = startOfMonth(now);
    const hoje = diaDeHoje(now);
    const primeiroDia = new Date(Date.UTC(hoje.getUTCFullYear(), hoje.getUTCMonth(), 1));

    const [
      allSales,
      allExpenses,
      monthSales,
      monthExpenses,
      openSales,
      installmentSales,
      allCustomPayments,
      monthCustomPayments,
      allOrders,
      monthOrders,
      openOrders,
    ] = await Promise.all([
      this.prisma.sale.findMany({ where: { status: 'concluida' } }),
      this.prisma.expense.findMany(),
      this.prisma.sale.findMany({
        where: { status: 'concluida', createdAt: { gte: monthStart } },
        include: { items: { include: { productVariant: { include: { product: true } } } } },
      }),
      this.prisma.expense.findMany({ where: { date: { gte: primeiroDia } } }),
      // Fiado e venda com link de cartao pendente sao o mesmo dinheiro prometido
      // que ainda nao entrou.
      this.prisma.sale.findMany({
        where: { status: { in: ['conta_aberta', 'aguardando_pagamento'] } },
      }),
      // Venda cancelada nao e parcela a receber.
      this.prisma.sale.findMany({
        where: { installments: { gt: 1 }, status: { notIn: ['cancelada'] } },
      }),
      this.prisma.customPayment.findMany(),
      this.prisma.customPayment.findMany({ where: { date: { gte: primeiroDia } } }),

      // As vendas da loja online. Esta tela lia só `sale` — o balcão — e
      // `customPayment`. Todo pedido do site ficava de fora: entradas do dia,
      // faturamento do mês e saldo em caixa mostravam a loja física como se
      // fosse o negócio inteiro. É o número que ia para o Google Ads decidir
      // orçamento.
      this.prisma.order.findMany({ where: { status: { in: PAID_ORDER_STATUSES } } }),
      this.prisma.order.findMany({
        where: { status: { in: PAID_ORDER_STATUSES }, createdAt: { gte: monthStart } },
        include: { items: true },
      }),
      this.prisma.order.findMany({ where: { status: 'aguardando_pagamento' } }),
    ]);

    // Custo das peças vendidas pelo site.
    //
    // O item do pedido guarda cor e tamanho como texto, não a chave da
    // variação — ele precisa sobreviver à peça ser renomeada ou apagada. Então
    // o custo é buscado depois, casando pelos três campos.
    const chavesDoMes = monthOrders.flatMap((o) =>
      o.items.map((i) => ({ productId: i.productId, color: i.color, size: i.size }))
    );
    // Mês sem venda pelo site não vai ao banco: `OR: []` é uma condição que não
    // casa com nada, e a consulta seria só ida e volta desperdiçada.
    const variantesDoMes = chavesDoMes.length
      ? await this.prisma.productVariant.findMany({
          where: { OR: chavesDoMes },
          include: { product: { select: { costPrice: true } } },
        })
      : [];
    const custoDaVariacao = new Map(
      variantesDoMes.map((v) => [
        `${v.productId}|${v.color}|${v.size}`,
        v.costPrice ?? v.product.costPrice,
      ])
    );

    const sum = (values: number[]) => values.reduce((acc, v) => acc + v, 0);

    const totalRevenue =
      sum(allSales.map((s) => s.total)) +
      sum(allCustomPayments.map((c) => c.amount)) +
      sum(allOrders.map((o) => o.total));
    const totalExpenses = sum(allExpenses.map((e) => e.amount));
    const cashBalance = totalRevenue - totalExpenses;

    const todayIn =
      sum(allSales.filter((s) => s.createdAt >= todayStart).map((s) => s.total)) +
      sum(allCustomPayments.filter((c) => diaDoLancamento(c.date) >= hoje).map((c) => c.amount)) +
      sum(allOrders.filter((o) => o.createdAt >= todayStart).map((o) => o.total));
    const todayOut = sum(allExpenses.filter((e) => diaDoLancamento(e.date) >= hoje).map((e) => e.amount));

    const monthRevenue =
      sum(monthSales.map((s) => s.total)) +
      sum(
        monthCustomPayments
          .filter((c) => diaDoLancamento(c.date) >= primeiroDia)
          .map((c) => c.amount)
      ) +
      sum(monthOrders.map((o) => o.total));
    const monthExpensesTotal = sum(
      monthExpenses.filter((e) => diaDoLancamento(e.date) >= primeiroDia).map((e) => e.amount)
    );

    const monthCogs =
      sum(
        monthSales.flatMap((sale) =>
          sale.items.map(
            (item) =>
              item.quantity *
              (item.unitCost ??
                item.productVariant.costPrice ??
                item.productVariant.product.costPrice)
          )
        )
      ) +
      sum(
        monthOrders.flatMap((order) =>
          order.items.map(
            (item) =>
              item.quantity *
              // O custo do dia da compra; pedido antigo, sem ele, usa o de hoje.
              (item.unitCost ??
                custoDaVariacao.get(`${item.productId}|${item.color}|${item.size}`) ??
                0)
          )
        )
      );
    /**
     * O frete que a cliente pagou, dentro do faturamento do mês.
     *
     * `order.total` inclui o frete, e o frete não é margem: ele entra e sai
     * para a transportadora. Somado ao faturamento e nunca descontado no lucro,
     * cada pedido enviado aparecia ~R$ 20 mais lucrativo do que foi — e quem
     * vende peça de R$ 90 com custo de R$ 40 estava lendo uma margem inflada em
     * quase metade. Retirada em Higienópolis sai com `shipping: 0` e não mexe
     * nesta conta.
     *
     * O faturamento (`monthRevenue`) continua bruto, com o frete, porque é isso
     * que "faturamento" quer dizer e é o que casa com a nota. Quem passa a
     * ignorar o frete é o lucro bruto, que é a conta de margem.
     */
    const monthShipping = sum(monthOrders.map((o) => o.shipping));
    const grossProfit = monthRevenue - monthShipping - monthCogs;

    return {
      cashBalance,
      todayIn,
      todayOut,
      monthRevenue,
      monthExpenses: monthExpensesTotal,
      /**
       * Quanto do faturamento do mês é frete cobrado da cliente. Fica exposto
       * para a diferença entre faturamento e lucro bruto ter explicação visível
       * no painel, em vez de parecer erro de conta.
       */
      monthShipping,
      grossProfit,
      // "Conta aberta" do balcão e pedido do site esperando pagamento são a
      // mesma coisa para quem olha o caixa: dinheiro prometido que ainda não
      // entrou. Somados, param de contar meia história.
      openAccounts: {
        count: openSales.length + openOrders.length,
        total: sum(openSales.map((s) => s.total)) + sum(openOrders.map((o) => o.total)),
      },
      installmentSales: {
        count: installmentSales.length,
        total: sum(installmentSales.map((s) => s.total)),
      },
      /** Só a loja online, para dar para separar de onde veio a venda. */
      onlineStore: {
        monthCount: monthOrders.length,
        monthRevenue: sum(monthOrders.map((o) => o.total)),
      },
    };
  }
}
