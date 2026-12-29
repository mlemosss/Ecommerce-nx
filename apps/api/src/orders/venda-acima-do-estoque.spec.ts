import { OrdersService } from './orders.service';

/**
 * A mala não baixa estoque, então duas clientes podem pagar pela última
 * unidade. O pagamento confirmado debita a quantidade inteira (saldo negativo)
 * e antes só gritava no log da Vercel — que ninguém lê. A equipe precisa do
 * e-mail [Dinheiro]: tem peça paga que não existe para entregar.
 */
function montar() {
  const emailService = { sendMoneyAlert: jest.fn(async () => undefined) };
  const service = new OrdersService(
    {} as never,
    {} as never,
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
  return { service, emailService };
}

const VARIANTE = { id: 'v1', color: 'Preto', size: 'M', stock: 1 };

function transacao() {
  return {
    productVariant: {
      updateMany: jest.fn(async () => ({ count: 0 })), // sem saldo: a baixa condicional falha
      update: jest.fn(async () => undefined),
    },
  };
}

describe('venda acima do estoque avisa a equipe', () => {
  it('moveStock devolve a falta em vez de só gritar no log', async () => {
    const t = montar();
    const tx = transacao();
    jest.spyOn(t.service['logger'], 'error').mockImplementation(() => undefined);
    jest
      .spyOn(t.service as never, 'findVariantForItem')
      .mockResolvedValue(VARIANTE as never);

    const faltas = await (t.service as never as {
      moveStock: (tx: unknown, items: unknown[], d: string, q: string) => Promise<unknown[]>;
    }).moveStock(
      tx,
      [{ productId: 'p1', productName: 'Legging Canelada', color: 'Preto', size: 'M', quantity: 3 }],
      'saida',
      'zerar'
    );

    expect(faltas).toEqual([
      { produto: 'Legging Canelada', cor: 'Preto', tamanho: 'M', pagas: 3, havia: 1 },
    ]);
    expect(tx.productVariant.update).toHaveBeenCalled(); // continua debitando tudo
  });

  it('moveStock com saldo suficiente não devolve falta nenhuma', async () => {
    const t = montar();
    const tx = transacao();
    tx.productVariant.updateMany.mockResolvedValueOnce({ count: 1 });
    jest
      .spyOn(t.service as never, 'findVariantForItem')
      .mockResolvedValue(VARIANTE as never);

    const faltas = await (t.service as never as {
      moveStock: (tx: unknown, items: unknown[], d: string, q: string) => Promise<unknown[]>;
    }).moveStock(
      tx,
      [{ productId: 'p1', productName: 'Legging Canelada', color: 'Preto', size: 'M', quantity: 1 }],
      'saida',
      'zerar'
    );

    expect(faltas).toEqual([]);
  });

  it('alertarFaltas manda um [Dinheiro] com uma linha por peça faltando', async () => {
    const t = montar();

    await (t.service as never as {
      alertarFaltas: (n: string, f: unknown[]) => Promise<void>;
    }).alertarFaltas('NX-1042', [
      { produto: 'Legging Canelada', cor: 'Preto', tamanho: 'M', pagas: 3, havia: 1 },
    ]);

    expect(t.emailService.sendMoneyAlert).toHaveBeenCalledTimes(1);
    const [alerta] = t.emailService.sendMoneyAlert.mock.calls[0] as unknown as [
      { titulo: string; linhas: string[] },
    ];
    expect(alerta.titulo).toMatch(/acima do estoque/i);
    expect(alerta.titulo).toMatch(/NX-1042/);
    expect(alerta.linhas[0]).toMatch(/Legging Canelada/);
    expect(alerta.linhas[0]).toMatch(/Faltam 2/);
  });

  it('saldo já negativo: conta só as peças DESTE pedido (−2 e 3 pagas → faltam 3)', async () => {
    const t = montar();

    await (t.service as never as {
      alertarFaltas: (n: string, f: unknown[]) => Promise<void>;
    }).alertarFaltas('NX-1043', [
      { produto: 'Legging Canelada', cor: 'Preto', tamanho: 'M', pagas: 3, havia: -2 },
    ]);

    const [alerta] = t.emailService.sendMoneyAlert.mock.calls[0] as unknown as [
      { titulo: string; linhas: string[] },
    ];
    expect(alerta.linhas[0]).toMatch(/havia -2/);
    expect(alerta.linhas[0]).toMatch(/Faltam 3 /);
  });

  it('sem falta nenhuma, não manda e-mail', async () => {
    const t = montar();

    await (t.service as never as {
      alertarFaltas: (n: string, f: unknown[]) => Promise<void>;
    }).alertarFaltas('NX-1042', []);

    expect(t.emailService.sendMoneyAlert).not.toHaveBeenCalled();
  });
});

/**
 * O caminho real: o webhook do Asaas confirma um Pix de 3 peças com 1 no
 * estoque. O aviso tem que sair DEPOIS do commit (e-mail dentro da transação
 * seguraria a conexão e, se a transação caísse, avisaria de uma venda que não
 * aconteceu) — e um aviso que falha não pode derrubar o webhook.
 */
describe('markPaidByAsaasPaymentId — venda acima do estoque', () => {
  function montarWebhook(opcoes: { saldo: number } = { saldo: 1 }) {
    const ordem: string[] = [];
    const order = {
      id: 'ped-1',
      orderNumber: 'NX-1042',
      createdAt: new Date('2026-09-01T12:00:00.000Z'),
      couponCode: null,
      asaasPaymentId: 'pay_123',
      status: 'aguardando_pagamento',
      items: [
        { productId: 'prod-1', productName: 'Legging Canelada', color: 'Preto', size: 'M', quantity: 3 },
      ],
    };
    const tx = {
      order: {
        updateMany: jest.fn(async () => ({ count: 1 })),
        findUnique: jest.fn(async () => ({ ...order, status: 'pago' })),
      },
      productVariant: {
        findFirst: jest.fn(async () => ({ id: 'var-1', stock: opcoes.saldo })),
        updateMany: jest.fn(async () => ({ count: opcoes.saldo >= 3 ? 1 : 0 })),
        update: jest.fn(async () => ({})),
      },
      coupon: { updateMany: jest.fn(async () => ({ count: 0 })) },
    };
    const prisma = {
      order: { findFirst: jest.fn(async () => order) },
      $transaction: jest.fn(async (fn: (t: unknown) => unknown) => {
        ordem.push('transacao:inicio');
        const r = await fn(tx);
        ordem.push('transacao:commit');
        return r;
      }),
    };
    const emailService = {
      sendPaymentApproved: jest.fn(async () => undefined),
      sendMoneyAlert: jest.fn(async () => {
        ordem.push('alerta');
      }),
    };
    const metaCapi = { sendPurchase: jest.fn(async () => undefined) };
    const service = new OrdersService(
      prisma as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      emailService as never,
      {} as never,
      metaCapi as never,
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
    jest.spyOn(service['logger'], 'error').mockImplementation(() => undefined);
    return { service, emailService, metaCapi, ordem };
  }

  it('manda o [Dinheiro] depois que a transação confirma', async () => {
    const t = montarWebhook();

    const resultado = await t.service.markPaidByAsaasPaymentId('pay_123');

    expect(resultado?.status).toBe('pago');
    expect(t.emailService.sendMoneyAlert).toHaveBeenCalledTimes(1);
    const [alerta] = t.emailService.sendMoneyAlert.mock.calls[0] as unknown as [
      { titulo: string; linhas: string[] },
    ];
    expect(alerta.titulo).toMatch(/NX-1042/);
    expect(alerta.linhas[0]).toMatch(/Faltam 2/);
    expect(t.ordem).toEqual(['transacao:inicio', 'transacao:commit', 'alerta']);
  });

  it('com saldo suficiente, não avisa ninguém', async () => {
    const t = montarWebhook({ saldo: 10 });

    await t.service.markPaidByAsaasPaymentId('pay_123');

    expect(t.emailService.sendMoneyAlert).not.toHaveBeenCalled();
  });

  it('aviso que falha não derruba o webhook nem os outros e-mails', async () => {
    const t = montarWebhook();
    t.emailService.sendMoneyAlert.mockRejectedValueOnce(new Error('Resend fora'));

    const resultado = await t.service.markPaidByAsaasPaymentId('pay_123');

    expect(resultado?.status).toBe('pago');
    expect(t.emailService.sendPaymentApproved).toHaveBeenCalledTimes(1);
    expect(t.metaCapi.sendPurchase).toHaveBeenCalledTimes(1);
  });
});
