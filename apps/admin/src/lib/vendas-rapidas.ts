import type { Order, OrderStatus, PaymentMethod, Sale, SaleStatus } from './types';
import { linkDeWhatsApp } from './whatsapp';

/**
 * Como cada status de venda rapida aparece em /admin/pedidos. Fiado conta como
 * "aguardando": o dinheiro prometido ainda nao entrou, o mesmo agrupamento que o
 * dashboard usa para "contas abertas".
 */
export const ROTULO_DA_VENDA: Record<SaleStatus, { label: string; style: string }> = {
  concluida: { label: 'Pago', style: 'bg-green-100 text-green-700' },
  conta_aberta: { label: 'Em aberto (fiado)', style: 'bg-amber-100 text-amber-700' },
  aguardando_pagamento: { label: 'Aguardando pagamento', style: 'bg-amber-100 text-amber-700' },
  cancelada: { label: 'Cancelado', style: 'bg-black/10 text-black/50' },
};

/** Inclui dinheiro, que existe em venda de balcao e nao em pedido do site. */
export const PAGAMENTO_DA_VENDA: Record<PaymentMethod, string> = {
  pix: 'Pix',
  cartao: 'Cartão',
  boleto: 'Boleto',
  dinheiro: 'Dinheiro',
};

export function nomeDaVenda(
  sale: Pick<Sale, 'customerName' | 'customer'>,
  fallback = 'Cliente não informada'
): string {
  return sale.customerName?.trim() || sale.customer?.name || fallback;
}

export type LinhaDePedidos = { tipo: 'pedido'; order: Order } | { tipo: 'venda'; sale: Sale };

/**
 * O filtro de status de Pedidos traduzido para a busca de vendas. "Enviados"
 * nao busca venda: balcao nao tem envio.
 */
export function statusDeVenda(filtro: OrderStatus | 'todos'): { buscar: boolean; status?: string } {
  switch (filtro) {
    case 'aguardando_pagamento':
      return { buscar: true, status: 'aguardando_pagamento,conta_aberta' };
    case 'pago':
      return { buscar: true, status: 'concluida' };
    case 'cancelado':
      return { buscar: true, status: 'cancelada' };
    case 'enviado':
      return { buscar: false };
    default:
      return { buscar: true };
  }
}

/** Pedidos e vendas rapidas numa lista so, mais recentes primeiro. */
export function mesclar(orders: Order[], sales: Sale[]): LinhaDePedidos[] {
  const linhas: LinhaDePedidos[] = [
    ...orders.map((order) => ({ tipo: 'pedido' as const, order })),
    ...sales.map((sale) => ({ tipo: 'venda' as const, sale })),
  ];
  const quando = (l: LinhaDePedidos) =>
    new Date(l.tipo === 'pedido' ? l.order.createdAt : l.sale.createdAt).getTime();
  return linhas.sort((a, b) => quando(b) - quando(a));
}

/**
 * Mensagem pronta com o link de pagamento. `null` quando nao ha telefone: a
 * venda de balcao muitas vezes so tem o nome, e `wa.me/?text=` sem numero e um
 * link quebrado.
 */
export function linkWhatsApp(
  telefone: string | null | undefined,
  nome: string,
  url: string
): string | null {
  const primeiro = nome.trim().split(/\s+/)[0];
  const saudacao = primeiro ? `Oi, ${primeiro}!` : 'Oi!';
  const texto = `${saudacao} Segue o link para pagar sua compra no cartão: ${url}`;
  // O número vem de `numeroWhatsApp`, que é o único lugar que sabe a regra do
  // código do país — havia cinco cópias dela no painel, todas erradas no DDD 55.
  return linkDeWhatsApp(telefone, texto);
}
