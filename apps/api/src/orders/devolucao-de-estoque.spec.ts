import { OrdersService } from './orders.service';

/**
 * Estoque devolvido pelo caminho do estorno e pelo caminho do "apagar pedido".
 *
 * Os dois leem o pedido FORA da transação e decidem, a partir do status lido, se
 * a peça volta ao estoque. Entre a leitura e a gravação cabe outro caminho: a
 * segunda aba do painel, ou o webhook do Asaas. Cada um dos dois erra para um
 * lado diferente, e os dois são invisíveis no painel.
 */

const ITEM = {
  productId: 'prod-1',
  productName: 'Legging Flow',
  color: 'Preto',
  size: 'M',
  quantity: 2,
};

const PEDIDO_BASE = {
  id: 'ped-1',
  orderNumber: 'NX-2001',
  // Depois das duas datas de corte do controle de estoque.
  createdAt: new Date('2026-10-01T12:00:00.000Z'),
  couponCode: null,
  asaasPaymentId: 'pay_777',
  items: [ITEM],
};

/**
 * @param statusLido o status que o serviço vê ANTES da transação
 * @param statusNoBanco o status que o banco realmente tem na hora de gravar
 */
function montar(statusLido: string, statusNoBanco: string = statusLido) {
  const pedidoLido = { ...PEDIDO_BASE, status: statusLido };
  const pedidoNoBanco = { ...PEDIDO_BASE, status: statusNoBanco };

  // O `updateMany` condicional só grava se o status do banco casar com o que
  // foi lido — é exatamente o que o Postgres faz, avaliando a condição no
  // momento da escrita.
  const orderUpdateMany = jest.fn(async ({ where }: { where: { status?: string } }) => ({
    count: where.status === undefined || where.status === statusNoBanco ? 1 : 0,
  }));

  const variantUpdate = jest.fn(async () => ({}));
  const variantUpdateMany = jest.fn(async () => ({ count: 1 }));
  const orderDelete = jest.fn(async () => ({}));
  const orderItemDeleteMany = jest.fn(async () => ({ count: 1 }));

  const tx = {
    order: {
      updateMany: orderUpdateMany,
      findUnique: jest.fn(async () => pedidoNoBanco),
      findUniqueOrThrow: jest.fn(async () => pedidoNoBanco),
      delete: orderDelete,
    },
    orderItem: { deleteMany: orderItemDeleteMany },
    productVariant: {
      findFirst: jest.fn(async () => ({ id: 'var-1', stock: 5 })),
      findMany: jest.fn(async () => []),
      update: variantUpdate,
      updateMany: variantUpdateMany,
    },
    coupon: { updateMany: jest.fn(async () => ({ count: 0 })) },
  };

  const prisma = {
    order: { findUnique: jest.fn(async () => pedidoLido) },
    $transaction: jest.fn(async (fn: (t: unknown) => unknown) => fn(tx)),
  };

  const asaas = {
    getPayment: jest.fn(async () => ({ id: 'pay_777', installment: null })),
    refundPayment: jest.fn(async () => ({})),
    refundInstallment: jest.fn(async () => ({})),
  };
  const emailService = { sendOrderRefunded: jest.fn(async () => undefined) };

  const service = new OrdersService(
    prisma as never,
    asaas as never,
    {} as never,
    {} as never,
    {} as never,
    emailService as never,
    {} as never,
    {} as never,
    {
      avaliar: jest.fn(async () => ({
        tentativaId: null,
        identidade: {},
        motivos: [],
      })),
      registrarResultado: jest.fn(),
    } as never,
    { exigir: jest.fn(async () => undefined) } as never
  );

  return {
    service,
    prisma,
    tx,
    asaas,
    emailService,
    orderUpdateMany,
    variantUpdate,
    variantUpdateMany,
    orderDelete,
  };
}

describe('refund — estorno', () => {
  it('devolve a peça ao estoque quando vence a corrida', async () => {
    const t = montar('pago');

    await t.service.refund('ped-1');

    // Entrada no estoque é `update` com increment (sem condição de saldo).
    expect(t.variantUpdate).toHaveBeenCalledWith({
      where: { id: 'var-1' },
      data: { stock: { increment: 2 } },
    });
    expect(t.emailService.sendOrderRefunded).toHaveBeenCalledTimes(1);
  });

  it('não credita estoque em dobro quando outro caminho já cancelou', async () => {
    // A lojista leu "pago", mas o webhook PAYMENT_REFUNDED já cancelou o pedido.
    const t = montar('pago', 'cancelado');

    await t.service.refund('ped-1');

    // A guarda tem que ser a PRIMEIRA escrita: o status velho na condição.
    expect(t.orderUpdateMany).toHaveBeenCalledWith({
      where: { id: 'ped-1', status: 'pago' },
      data: { status: 'cancelado' },
    });
    // Perdeu a corrida: nada de estoque. Creditar aqui faria a loja anunciar
    // duas peças que ela não tem.
    expect(t.variantUpdate).not.toHaveBeenCalled();
    // E nada de segundo "seu estorno foi feito" na caixa de entrada da cliente.
    expect(t.emailService.sendOrderRefunded).not.toHaveBeenCalled();
  });
});

describe('remove — apagar pedido', () => {
  it('devolve a peça quando o pedido apagado segurava estoque', async () => {
    const t = montar('pago');

    await t.service.remove('ped-1');

    expect(t.variantUpdate).toHaveBeenCalledWith({
      where: { id: 'var-1' },
      data: { stock: { increment: 2 } },
    });
    expect(t.orderDelete).toHaveBeenCalled();
  });

  it('usa o status do banco, não o que foi lido antes da transação', async () => {
    // A lojista abriu um pedido "aguardando pagamento" e clicou em apagar no
    // instante em que o PAYMENT_RECEIVED chegou. O webhook venceu: debitou a
    // peça e marcou "pago".
    const t = montar('aguardando_pagamento', 'pago');

    await t.service.remove('ped-1');

    // Com o status velho, `holdsStock` dizia "não segurava nada" e o pedido era
    // apagado SEM devolver a peça — uma unidade a menos no estoque para sempre,
    // e nenhum pedido que explicasse onde ela foi.
    expect(t.variantUpdate).toHaveBeenCalledWith({
      where: { id: 'var-1' },
      data: { stock: { increment: 2 } },
    });
    expect(t.orderDelete).toHaveBeenCalled();
  });

  it('não explode se outro caminho já apagou o pedido', async () => {
    const t = montar('pago');
    t.tx.order.findUnique = jest.fn(async () => null);

    await expect(t.service.remove('ped-1')).resolves.toEqual({ deleted: true });

    expect(t.variantUpdate).not.toHaveBeenCalled();
    expect(t.orderDelete).not.toHaveBeenCalled();
  });
});

describe('moveStock — a variação que o item aponta', () => {
  it('casa ignorando maiúsculas quando a cor foi renomeada', async () => {
    const t = montar('pago');
    // "preto" no pedido, "Preto" no catálogo: o painel renomeou depois da compra.
    t.tx.productVariant.findFirst = jest.fn(async () => null);
    t.tx.productVariant.findMany = jest.fn(async () => [{ id: 'var-9', stock: 5 }]);

    await t.service.remove('ped-1');

    // Antes, o `continue` calado fazia a peça nunca voltar ao estoque.
    expect(t.variantUpdate).toHaveBeenCalledWith({
      where: { id: 'var-9' },
      data: { stock: { increment: 2 } },
    });
  });

  it('não chuta quando duas variações diferem só no caixa das letras', async () => {
    const t = montar('pago');
    t.tx.productVariant.findFirst = jest.fn(async () => null);
    t.tx.productVariant.findMany = jest.fn(async () => [
      { id: 'var-9', stock: 5 },
      { id: 'var-10', stock: 3 },
    ]);
    const grito = jest.spyOn(t.service['logger'], 'error').mockImplementation(() => undefined);

    await t.service.remove('ped-1');

    expect(t.variantUpdate).not.toHaveBeenCalled();
    expect(grito).toHaveBeenCalledWith(expect.stringContaining('ESTOQUE NÃO MOVIMENTADO'));
    grito.mockRestore();
  });

  it('grita no log quando não existe variação nenhuma', async () => {
    const t = montar('pago');
    t.tx.productVariant.findFirst = jest.fn(async () => null);
    t.tx.productVariant.findMany = jest.fn(async () => []);
    const grito = jest.spyOn(t.service['logger'], 'error').mockImplementation(() => undefined);

    await t.service.remove('ped-1');

    // O pedido ainda é apagado — não movimentar estoque não é motivo para
    // travar a lojista. Mas o saldo errado passa a ter rastro.
    expect(t.orderDelete).toHaveBeenCalled();
    expect(grito).toHaveBeenCalledWith(expect.stringContaining('ESTOQUE NÃO MOVIMENTADO'));
    grito.mockRestore();
  });
});
