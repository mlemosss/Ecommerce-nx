import type { OrderStatus } from './types';

export interface AcaoDoPedido {
  status: OrderStatus;
  rotulo: string;
  /** O que a lojista lê antes de confirmar. */
  confirmacao: string;
}

interface PedidoDaAcao {
  status: OrderStatus;
  orderNumber: string;
  customerName: string;
  total: number;
}

/** As mudanças de status que fazem sentido a partir do status atual. */
export function acoesDoPedido(pedido: PedidoDaAcao): AcaoDoPedido[] {
  const valor = pedido.total.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const quem = `pedido ${pedido.orderNumber}, de ${pedido.customerName} (${valor})`;
  const { status } = pedido;

  const pagar: AcaoDoPedido = {
    status: 'pago',
    rotulo: 'Marcar como pago',
    confirmacao: `Marcar como pago o ${quem}?\n\nA peça sai do estoque e a cliente recebe o aviso de pagamento aprovado.`,
  };
  const cancelar: AcaoDoPedido = {
    status: 'cancelado',
    rotulo: status === 'aguardando_pagamento' ? 'Cancelar pedido' : 'Cancelar sem estornar',
    confirmacao:
      status === 'aguardando_pagamento'
        ? `Cancelar o ${quem}?\n\nA cobrança no Asaas é apagada.`
        : `Cancelar o ${quem} SEM estornar?\n\nA peça volta ao estoque e o dinheiro não é devolvido.`,
  };
  const aguardar: AcaoDoPedido = {
    status: 'aguardando_pagamento',
    rotulo: 'Voltar p/ aguardando',
    confirmacao: `Voltar para "aguardando pagamento" o ${quem}?`,
  };

  switch (status) {
    case 'aguardando_pagamento':
      return [pagar, cancelar];
    case 'pago':
      return [
        {
          status: 'enviado',
          rotulo: 'Marcar como enviado',
          confirmacao: `Marcar como enviado o ${quem}?\n\nA cliente recebe o e-mail de envio.`,
        },
        cancelar,
        aguardar,
      ];
    case 'enviado':
      return [
        {
          status: 'pago',
          rotulo: 'Desfazer envio',
          confirmacao: `Voltar para "pago" o ${quem}?\n\nUse se marcou o envio por engano.`,
        },
        cancelar,
      ];
    case 'cancelado':
      return [pagar, aguardar];
  }
}
