import { BadRequestException, Logger } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

type Tx = Prisma.TransactionClient;

export interface StockItem {
  productVariantId: string;
  quantity: number;
}

const logger = new Logger('SaleStock');

/**
 * Tira do estoque, de forma atomica.
 *
 * O `updateMany` condicional faz a checagem e a gravacao na mesma operacao: a
 * versao antiga lia o saldo em JavaScript e gravava `saldo - quantidade`, e
 * duas vendas da ultima peca (balcao e webhook, por exemplo) liam 1 e gravavam
 * 0 — duas pecas vendidas, saldo zero, e o negativo que denunciaria o erro
 * nunca aparecia.
 *
 * - `recusar` (venda no balcao, edicao manual): falta de estoque interrompe.
 * - `negativar` (confirmacao de pagamento do Asaas): o dinheiro ja entrou e nao
 *   se recusa. Debita a quantidade INTEIRA, deixa o saldo negativo e grita no
 *   log. Zerar em vez de negativar parecia mais limpo e nao era: a devolucao
 *   credita a quantidade cheia, e a loja passaria a anunciar pecas que nao
 *   existem. O negativo e o aviso mais honesto: "-2" quer dizer duas pecas
 *   devendo.
 */
export async function debitStock(
  tx: Tx,
  items: StockItem[],
  onShortage: 'recusar' | 'negativar'
): Promise<void> {
  for (const item of items) {
    const { count } = await tx.productVariant.updateMany({
      where: { id: item.productVariantId, stock: { gte: item.quantity } },
      data: { stock: { decrement: item.quantity } },
    });
    if (count > 0) continue;

    const variant = await tx.productVariant.findUnique({
      where: { id: item.productVariantId },
      include: { product: { select: { name: true } } },
    });
    const label = variant
      ? `${variant.product.name} (${variant.color}/${variant.size})`
      : item.productVariantId;

    if (onShortage === 'recusar') {
      throw new BadRequestException(`Estoque insuficiente para ${label}`);
    }
    if (!variant) continue;

    await tx.productVariant.update({
      where: { id: item.productVariantId },
      data: { stock: { decrement: item.quantity } },
    });
    logger.error(
      `VENDA ACIMA DO ESTOQUE: ${label} — vendidas ${item.quantity}, havia ${variant.stock}. ` +
        `Faltam ${item.quantity - variant.stock} peças para entregar esta venda.`
    );
  }
}

export async function returnStock(tx: Tx, items: StockItem[]): Promise<void> {
  for (const item of items) {
    await tx.productVariant.update({
      where: { id: item.productVariantId },
      data: { stock: { increment: item.quantity } },
    });
  }
}
