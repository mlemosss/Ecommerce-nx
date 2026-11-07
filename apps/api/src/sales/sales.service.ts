import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AsaasService } from '../asaas/asaas.service';
import { CreateSaleDto, UpdateSaleStatusDto } from './dto/sale.dto';
import { validateSaleRequest } from './sale-rules';
import { debitStock } from './sale-stock';

const SALE_INCLUDE: Prisma.SaleInclude = {
  customer: true,
  items: { include: { productVariant: { include: { product: true } } } },
};

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

@Injectable()
export class SalesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly asaas: AsaasService
  ) {}

  findAll() {
    return this.prisma.sale.findMany({ include: SALE_INCLUDE, orderBy: { createdAt: 'desc' } });
  }

  async findOne(id: string) {
    const sale = await this.prisma.sale.findUnique({ where: { id }, include: SALE_INCLUDE });
    if (!sale) throw new NotFoundException('Venda não encontrada');
    return sale;
  }

  /**
   * Le as variacoes e calcula o total NO SERVIDOR: o formulario nao envia preco.
   * `checkStock` so confere o saldo (venda com link: nada e debitado ainda).
   */
  private async priceItems(
    tx: Prisma.TransactionClient,
    items: CreateSaleDto['items'],
    checkStock: boolean
  ) {
    let total = 0;
    const itemsData: { productVariantId: string; quantity: number; unitPrice: number }[] = [];

    for (const item of items) {
      const variant = await tx.productVariant.findUnique({
        where: { id: item.productVariantId },
        include: { product: true },
      });
      if (!variant) {
        throw new BadRequestException(`Variação ${item.productVariantId} não encontrada`);
      }
      if (checkStock && variant.stock < item.quantity) {
        throw new BadRequestException(
          `Estoque insuficiente para ${variant.product.name} (${variant.color}/${variant.size})`
        );
      }
      const unitPrice = variant.price ?? variant.product.price;
      total += unitPrice * item.quantity;
      itemsData.push({ productVariantId: variant.id, quantity: item.quantity, unitPrice });
    }

    return { itemsData, total: round2(total) };
  }

  async create(dto: CreateSaleDto) {
    const request = validateSaleRequest(dto);

    return this.prisma.$transaction(async (tx) => {
      const { itemsData, total } = await this.priceItems(tx, dto.items, false);
      // Debita ANTES de gravar a venda: se faltar peca, nada fica pela metade.
      await debitStock(tx, itemsData, 'recusar');

      return tx.sale.create({
        data: {
          customerId: dto.customerId,
          customerName: request.customerName,
          customerDocument: null,
          paymentMethod: dto.paymentMethod,
          status: request.status,
          installments: dto.installments ?? 1,
          total,
          items: { create: itemsData },
        },
        include: SALE_INCLUDE,
      });
    });
  }

  async updateStatus(id: string, dto: UpdateSaleStatusDto) {
    await this.findOne(id);
    return this.prisma.sale.update({
      where: { id },
      data: { status: dto.status },
      include: SALE_INCLUDE,
    });
  }
}
