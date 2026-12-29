interface ResultadoDoPedido {
  order: { id: string; orderNumber: string; total: number; status: string };
  paymentUrl?: string | null;
  paid?: boolean;
  pix?: { encodedImage: string; payload: string; expirationDate?: string } | null;
  paymentWarning?: string | null;
  challengeUrl?: string | null;
}

/**
 * O que `POST /orders` pode devolver a quem chamou.
 *
 * A rota é pública, e o pedido gravado carrega o custo de cada peça
 * (`unitCost`, a margem da loja), o CPF, o token do link de avaliação e os
 * cookies do Meta. A loja só usa id, número e total; o resto não sai.
 * Lista branca, e não "tirar os campos sensíveis": campo novo no pedido
 * nasce fora da resposta.
 */
export function respostaPublicaDoPedido(r: ResultadoDoPedido) {
  return {
    order: {
      id: r.order.id,
      orderNumber: r.order.orderNumber,
      total: r.order.total,
      status: r.order.status,
    },
    paymentUrl: r.paymentUrl ?? null,
    paid: r.paid ?? false,
    pix: r.pix ?? null,
    paymentWarning: r.paymentWarning ?? null,
    challengeUrl: r.challengeUrl ?? null,
  };
}
