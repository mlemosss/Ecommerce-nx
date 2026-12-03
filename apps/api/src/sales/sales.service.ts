import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AsaasService } from '../asaas/asaas.service';
import { CreateSaleDto, FindSalesQueryDto, UpdateSaleStatusDto } from './dto/sale.dto';
import {
  parseSaleStatuses,
  saleIdFromReference,
  saleReference,
  stockMoveFor,
  validateSaleRequest,
} from './sale-rules';
import { debitStock, returnStock } from './sale-stock';

const SALE_INCLUDE: Prisma.SaleInclude = {
  customer: true,
  items: { include: { productVariant: { include: { product: true } } } },
};

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/** Mesmo prazo das cobrancas de pedido do site. */
const PAYMENT_DUE_DAYS = 3;

function dueDate(from = new Date()): string {
  return new Date(from.getTime() + PAYMENT_DUE_DAYS * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

@Injectable()
export class SalesService {
  private readonly logger = new Logger(SalesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly asaas: AsaasService
  ) {}

  /**
   * Os mesmos filtros de `GET /orders` (status, busca, limite), para a tela de
   * Pedidos intercalar as duas listas. Sem parametros, devolve tudo.
   *
   * `status` presente mas sem nenhum valor valido filtra para NADA: tratar como
   * "sem filtro" devolveria todas as vendas a quem pediu um status que nao existe.
   */
  findAll(query: FindSalesQueryDto = {}) {
    const where: Prisma.SaleWhereInput = {};
    if (query.status !== undefined) where.status = { in: parseSaleStatuses(query.status) };

    const q = query.q?.trim();
    if (q) {
      where.OR = [
        { customerName: { contains: q, mode: 'insensitive' } },
        { customer: { name: { contains: q, mode: 'insensitive' } } },
      ];
    }

    return this.prisma.sale.findMany({
      where,
      include: SALE_INCLUDE,
      orderBy: { createdAt: 'desc' },
      ...(query.limit ? { take: query.limit } : {}),
    });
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
    const itemsData: {
      productVariantId: string;
      quantity: number;
      unitPrice: number;
      unitCost: number;
    }[] = [];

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
      itemsData.push({
        productVariantId: variant.id,
        quantity: item.quantity,
        unitPrice,
        // Custo do dia da venda, gravado para o CMV não mudar com reajuste.
        unitCost: variant.costPrice ?? variant.product.costPrice,
      });
    }

    return { itemsData, total: round2(total) };
  }

  async create(dto: CreateSaleDto) {
    const request = validateSaleRequest(dto);

    // Sem Asaas nao ha o que gerar: recusa antes de gravar qualquer coisa.
    if (request.link && !this.asaas.isConfigured()) {
      throw new BadRequestException(
        'O Asaas não está configurado na loja, então não dá para gerar o link. Feche a venda como paga ou configure o Asaas.'
      );
    }

    const sale = await this.prisma.$transaction(async (tx) => {
      const { itemsData, total } = await this.priceItems(tx, dto.items, request.link);
      // Com link NADA e debitado: a peca continua disponivel ate o pagamento cair.
      // Sem link, debita ANTES de gravar a venda: se faltar peca, nada fica pela metade.
      if (!request.link) await debitStock(tx, itemsData, 'recusar');

      return tx.sale.create({
        data: {
          customerId: dto.customerId,
          customerName: request.customerName,
          customerDocument: request.documentDigits,
          paymentMethod: dto.paymentMethod,
          status: request.status,
          installments: dto.installments ?? 1,
          total,
          items: { create: itemsData },
        },
        include: SALE_INCLUDE,
      });
    });

    return request.link ? this.attachCharge(sale) : sale;
  }

  /**
   * Cria a cobranca no Asaas e guarda o link na venda.
   *
   * Cobranca de cartao SEM `creditCard`: o Asaas devolve a fatura hospedada, onde
   * a cliente digita o cartao sozinha. Nenhum estoque se moveu ate aqui, entao
   * falhar e simples: cancela a venda e nao ha o que desfazer.
   */
  private async attachCharge(sale: {
    id: string;
    total: number;
    installments: number;
    customerName: string | null;
    customerDocument: string | null;
  }) {
    let paymentId: string | undefined;
    try {
      const customer = await this.asaas.createCustomer({
        name: sale.customerName as string,
        cpfCnpj: sale.customerDocument as string,
      });
      const payment = await this.asaas.createPayment({
        customer: customer.id,
        billingType: 'CREDIT_CARD',
        value: sale.total,
        dueDate: dueDate(),
        description: 'Venda balcão',
        externalReference: saleReference(sale.id),
        ...(sale.installments > 1
          ? { installmentCount: sale.installments, totalValue: sale.total }
          : {}),
      });
      paymentId = payment?.id;
      if (!payment?.id || !payment.invoiceUrl) {
        throw new Error('O Asaas não devolveu o link da cobrança.');
      }

      return await this.prisma.sale.update({
        where: { id: sale.id },
        data: {
          asaasCustomerId: customer.id,
          asaasPaymentId: payment.id,
          asaasInvoiceUrl: payment.invoiceUrl,
        },
        include: SALE_INCLUDE,
      });
    } catch (err) {
      const motivo = err instanceof Error ? err.message : String(err);
      // O log vem ANTES do cancelamento: se o banco estiver fora, o cancelamento tambem
      // falha, e e justamente a mencao a cobranca viva no Asaas que nao pode se perder.
      this.logger.error(
        `Venda ${sale.id}: falha ao gerar o link de pagamento${paymentId ? ` (cobrança ${paymentId} já existe no Asaas, conferir)` : ''}. Erro: ${motivo}`
      );
      try {
        await this.prisma.sale.updateMany({
          where: { id: sale.id, status: 'aguardando_pagamento' },
          data: { status: 'cancelada' },
        });
      } catch (cancelErr) {
        this.logger.error(
          `Venda ${sale.id}: não foi possível cancelar a venda após a falha do link, cancelar à mão. Erro: ${cancelErr instanceof Error ? cancelErr.message : String(cancelErr)}`
        );
      }
      throw new BadRequestException(`Não foi possível gerar o link de pagamento: ${motivo}`);
    }
  }

  /**
   * Muda o status e move o estoque pela tabela de transicao (`stockMoveFor`).
   *
   * Antes so o texto do status mudava: nao existia `cancelada`, e a venda
   * registrada errada so se desfazia ajustando o estoque na mao, sem rastro.
   * O `updateMany` condicional impede o credito em dobro quando duas telas
   * cancelam a mesma venda ao mesmo tempo. Edicao manual RECUSA estoque
   * insuficiente ao reabrir; so o pagamento confirmado pelo Asaas negativa.
   */
  async updateStatus(id: string, dto: UpdateSaleStatusDto) {
    return this.prisma.$transaction(async (tx) => {
      const sale = await tx.sale.findUnique({ where: { id }, include: { items: true } });
      if (!sale) throw new NotFoundException('Venda não encontrada');

      // Venda com link pendente so sai desse estado por duas portas: o pagamento
      // confirmado pelo Asaas ou o cancelamento. Fechar na mao debitaria o estoque
      // com a cobranca ainda viva, e o pagamento que chegasse depois cairia no ramo
      // silencioso de venda concluida, sem rastro de que o dinheiro entrou.
      if (sale.status === 'aguardando_pagamento' && dto.status !== 'cancelada') {
        throw new BadRequestException(
          'Esta venda espera o pagamento do link: confirme no Asaas ou cancele a venda e refaça.'
        );
      }

      if (sale.status !== dto.status) {
        const { count } = await tx.sale.updateMany({
          where: { id, status: sale.status },
          data: { status: dto.status },
        });
        if (count === 0) {
          throw new ConflictException(
            'Esta venda mudou enquanto você a editava. Atualize a tela e tente de novo.'
          );
        }

        const move = stockMoveFor(sale.status, dto.status);
        if (move === 'debitar') await debitStock(tx, sale.items, 'recusar');
        if (move === 'devolver') await returnStock(tx, sale.items);
      }

      return tx.sale.findUnique({ where: { id }, include: SALE_INCLUDE });
    });
  }

  /** Ha venda com esta cobranca? Decide para onde o webhook do Asaas despacha. */
  async existsByAsaasPaymentId(paymentId: string): Promise<boolean> {
    return (await this.prisma.sale.count({ where: { asaasPaymentId: paymentId } })) > 0;
  }

  /**
   * Pelo id da cobranca; se o vinculo nao foi gravado (a gravacao pos-cobranca
   * falhou), pelo `externalReference` com prefixo `sale:`. Referencia de pedido
   * nao e procurada aqui.
   */
  private async findByPayment(paymentId: string, externalReference?: string) {
    const bound = await this.prisma.sale.findFirst({
      where: { asaasPaymentId: paymentId },
      include: { items: true },
    });
    if (bound) return bound;

    const id = saleIdFromReference(externalReference);
    if (!id) return null;
    return this.prisma.sale.findUnique({ where: { id }, include: { items: true } });
  }

  /**
   * Pagamento confirmado: a venda sai de `aguardando_pagamento` e a peca sai do
   * estoque.
   *
   * A trava e o `updateMany` condicional, que so promove a partir de
   * `aguardando_pagamento`. Sem ela, o PAYMENT_RECEIVED da liquidacao do cartao
   * (~30 dias depois, uma vez por parcela) ressuscitaria uma venda cancelada nesse
   * meio tempo e debitaria o estoque de novo.
   *
   * Estoque insuficiente NAO recusa: o dinheiro ja entrou. Debita tudo, negativa
   * o saldo e grita no log (`debitStock` com 'negativar').
   */
  async markPaidByAsaasPaymentId(paymentId: string, externalReference?: string) {
    const sale = await this.findByPayment(paymentId, externalReference);
    if (!sale) {
      this.logger.error(
        `Pagamento ${paymentId} confirmado no Asaas, mas nenhuma venda foi encontrada ` +
          `(referência: ${externalReference ?? 'nenhuma'}). Conferir no painel do Asaas.`
      );
      return null;
    }

    return this.prisma.$transaction(async (tx) => {
      const { count } = await tx.sale.updateMany({
        where: { id: sale.id, status: 'aguardando_pagamento' },
        data: {
          status: 'concluida',
          // Grava o vinculo que faltava, se a venda foi achada pela referencia.
          ...(sale.asaasPaymentId ? {} : { asaasPaymentId: paymentId }),
        },
      });

      if (count === 0) {
        // Nao decide pelo `sale.status` lido la em cima: a venda pode ter sido
        // cancelada (ou mudado de estado) entre aquela leitura e o updateMany. O
        // status que vale e o de agora, lido na mesma transacao.
        const fresh = await tx.sale.findUnique({
          where: { id: sale.id },
          select: { status: true },
        });

        // Concluida: evento repetido ou liquidacao tardia de venda ja paga. Normal.
        if (fresh?.status === 'concluida') return null;

        // Em todo o resto o dinheiro entrou e a venda nao esta paga: nao ressuscita
        // e nao debita, mas precisa de gente olhando.
        if (!fresh) {
          this.logger.error(
            `PAGAMENTO EM VENDA INEXISTENTE: o Asaas confirmou o pagamento ${paymentId}, ` +
              `mas a venda ${sale.id} não existe mais. Conferir no painel do Asaas.`
          );
        } else if (fresh.status === 'cancelada') {
          this.logger.error(
            `DINHEIRO EM VENDA CANCELADA: o Asaas confirmou o pagamento ${paymentId}, ` +
              `mas a venda ${sale.id} está cancelada. Conferir se a cliente deve ser reembolsada.`
          );
        } else {
          this.logger.error(
            `PAGAMENTO EM VENDA ${fresh.status}: o Asaas confirmou o pagamento ${paymentId}, ` +
              `mas a venda ${sale.id} não está aguardando pagamento (status: ${fresh.status}). ` +
              'Conferir no painel do Asaas.'
          );
        }
        return null;
      }

      await debitStock(tx, sale.items, 'negativar');
      return tx.sale.findUnique({ where: { id: sale.id }, include: SALE_INCLUDE });
    });
  }

  /**
   * Cobranca estornada, excluida ou contestada (vencimento NAO chega aqui: o
   * webhook deixa a venda aguardando). Cancela so quem ainda aguardava: nao ha
   * estoque a devolver (nunca saiu). Venda concluida/em conta nao e desfeita por
   * evento do Asaas; isso vai para o log de erro.
   */
  async markCancelledByAsaasPaymentId(paymentId: string, externalReference?: string): Promise<boolean> {
    const sale = await this.findByPayment(paymentId, externalReference);
    if (!sale) {
      this.logger.warn(`Cobrança ${paymentId} cancelada no Asaas, mas nenhuma venda foi encontrada.`);
      return false;
    }
    if (sale.status === 'cancelada') {
      this.logger.warn(
        `Evento de cancelamento do Asaas ignorado: a venda ${sale.id} já está cancelada, nada a fazer.`
      );
      return false;
    }
    if (sale.status !== 'aguardando_pagamento') {
      // concluida / conta_aberta: a venda conta como faturamento e o Asaas diz que o
      // dinheiro foi devolvido, excluido ou contestado. Nao desfazemos sozinhos.
      this.logger.error(
        `ESTORNO EM VENDA ${sale.status}: o Asaas informou cancelamento/estorno da cobrança ${paymentId}, ` +
          `mas a venda ${sale.id} está ${sale.status} e conta como faturamento. ` +
          'O dinheiro pode ter saído: conferir no Asaas e cancelar a venda pelo Histórico se for o caso.'
      );
      return false;
    }

    const { count } = await this.prisma.sale.updateMany({
      where: { id: sale.id, status: 'aguardando_pagamento' },
      data: { status: 'cancelada' },
    });
    return count > 0;
  }
}
