import { acoesDoPedido } from '../src/lib/acoes-do-pedido';
import { formatDia, hojeNaLoja } from '../src/lib/format';

const PEDIDO = { orderNumber: 'NE100001', customerName: 'Ana', total: 150 };
const status = (de: Parameters<typeof acoesDoPedido>[0]['status']) =>
  acoesDoPedido({ ...PEDIDO, status: de }).map((a) => a.status);

describe('botões de status do pedido', () => {
  it('pedido não pago não pode ser marcado como enviado', () => {
    expect(status('aguardando_pagamento')).toEqual(['pago', 'cancelado']);
  });

  it('pago: enviar, cancelar ou voltar para aguardando', () => {
    expect(status('pago')).toEqual(['enviado', 'cancelado', 'aguardando_pagamento']);
  });

  it('enviado: desfazer o envio ou cancelar', () => {
    expect(status('enviado')).toEqual(['pago', 'cancelado']);
  });

  it('cancelado: reabrir ou registrar um pagamento atrasado', () => {
    expect(status('cancelado')).toEqual(['pago', 'aguardando_pagamento']);
  });

  it('toda ação pergunta antes, dizendo o pedido', () => {
    for (const de of ['aguardando_pagamento', 'pago', 'enviado', 'cancelado'] as const) {
      for (const acao of acoesDoPedido({ ...PEDIDO, status: de })) {
        expect(acao.confirmacao).toContain('NE100001');
      }
    }
  });

  it('cancelar pedido pago avisa que o dinheiro não é devolvido', () => {
    const cancelar = acoesDoPedido({ ...PEDIDO, status: 'pago' }).find(
      (a) => a.status === 'cancelado'
    );
    expect(cancelar?.confirmacao).toMatch(/não é devolvido/);
  });
});

describe('datas de lançamento no painel', () => {
  it('mostra o dia gravado, sem voltar um', () => {
    expect(formatDia('2026-12-01T00:00:00.000Z')).toBe('01/12/2026');
  });

  it('sugere o dia de Brasília mesmo depois das 21h', () => {
    expect(hojeNaLoja(new Date('2026-12-02T01:00:00.000Z'))).toBe('2026-12-01');
  });
});
