import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ASAAS_PAID_STATUSES, AsaasRecusou, AsaasService } from '../asaas/asaas.service';
import { PrismaService } from '../prisma/prisma.service';
import { MOTIVOS, Motivo } from './motivos';

/** O dinheiro voltou, ou está em vias de voltar, para quem pagou. */
export const ASAAS_DEVOLVIDO = new Set([
  'REFUNDED',
  'REFUND_REQUESTED',
  'REFUND_IN_PROGRESS',
  'CHARGEBACK_REQUESTED',
  'CHARGEBACK_DISPUTE',
  'AWAITING_CHARGEBACK_REVERSAL',
]);

/** Diferença de centavo de parcelamento não é pagamento a menor. */
export const TOLERANCIA_DE_VALOR = 0.05;

const SEM_RESPOSTA =
  'Não consegui conferir o pagamento no Asaas agora. Tente de novo em alguns instantes.';

export interface PedidoParaLiberar {
  id: string;
  orderNumber: string;
  status: string;
  total: number;
  asaasPaymentId: string | null;
  paidVia: string | null;
  reviewStatus: string | null;
  reviewReasons: string[];
}

/**
 * A última porta antes de a peça sair: etiqueta comprada ou pedido "enviado".
 *
 * O status do nosso banco foi verdade quando o webhook chegou. Entre isso e a
 * postagem passam dias, e nesse meio o cartão pode ter sido contestado ou
 * estornado direto no Asaas. A pergunta é feita de novo, a quem tem o dinheiro.
 */
@Injectable()
export class LiberacaoDoPedido {
  private readonly logger = new Logger(LiberacaoDoPedido.name);

  constructor(private readonly prisma: PrismaService, private readonly asaas: AsaasService) {}

  /** Lança quando o pedido não pode sair, com o que a lojista deve fazer. */
  async exigir(pedido: PedidoParaLiberar): Promise<void> {
    if (pedido.status === 'aguardando_pagamento' || pedido.status === 'cancelado') {
      throw new BadRequestException('Só dá para enviar pedido pago.');
    }
    if (pedido.reviewStatus === 'pendente') {
      throw new ConflictException(
        `O pedido ${pedido.orderNumber} está em revisão. Confira os motivos em Pedidos e toque em ` +
          '"Liberar pedido" antes de enviar.'
      );
    }
    if (!pedido.asaasPaymentId || !this.asaas.isConfigured()) return;

    const motivo = await this.problemaNoAsaas(pedido.asaasPaymentId, pedido);
    if (!motivo) return;

    // A lojista já viu este mesmo motivo e liberou: a decisão é dela.
    if (pedido.reviewStatus === 'aprovado' && pedido.reviewReasons.includes(motivo)) return;

    await this.prisma.order.updateMany({
      where: { id: pedido.id },
      data: {
        reviewStatus: 'pendente',
        reviewedAt: null,
        reviewReasons: [...new Set([...pedido.reviewReasons, motivo])],
      },
    });
    throw new ConflictException(
      `${MOTIVOS[motivo]} O pedido ${pedido.orderNumber} foi para revisão: confira a cobrança no ` +
        'painel do Asaas antes de enviar.'
    );
  }

  private async problemaNoAsaas(
    paymentId: string,
    pedido: Pick<PedidoParaLiberar, 'paidVia' | 'total'>
  ): Promise<Motivo | null> {
    const peloAsaas = pedido.paidVia === 'asaas';
    let cobranca: Awaited<ReturnType<AsaasService['getPayment']>>;
    try {
      cobranca = await this.asaas.getPayment(paymentId);
    } catch (err) {
      // Não achou é resposta; rede caída ou chave recusada é falta dela.
      if (err instanceof AsaasRecusou && err.statusDoAsaas === 404) {
        return peloAsaas ? 'pagamento_nao_confirmado' : null;
      }
      if (err instanceof AsaasRecusou && [401, 403].includes(err.statusDoAsaas ?? 0)) {
        throw new ServiceUnavailableException(
          'O Asaas recusou a chave da loja, e sem ela não dá para conferir o pagamento. Troque a ' +
            'chave do Asaas nas configurações da API.'
        );
      }
      this.logger.error(`Cobrança ${paymentId} não pôde ser conferida: ${err}`);
      throw new ServiceUnavailableException(SEM_RESPOSTA);
    }

    if (ASAAS_DEVOLVIDO.has(cobranca.status)) return 'pagamento_devolvido';
    if (!cobranca.deleted && ASAAS_PAID_STATUSES.has(cobranca.status)) {
      return peloAsaas && (await this.pagouMenos(cobranca, pedido.total)) ? 'valor_diferente' : null;
    }
    // Recebido por fora (Pix direto, dinheiro): a cobrança fica em aberto mesmo.
    return peloAsaas ? 'pagamento_nao_confirmado' : null;
  }

  /** De novo aqui porque, na hora do aviso, o Asaas pode não ter respondido. */
  private async pagouMenos(
    cobranca: { value?: number; installment?: string | null },
    total: number
  ): Promise<boolean> {
    let valor = cobranca.value;
    if (cobranca.installment) {
      try {
        valor = (await this.asaas.getInstallment(cobranca.installment)).value;
      } catch (err) {
        this.logger.error(`Parcelamento ${cobranca.installment} não pôde ser conferido: ${err}`);
        throw new ServiceUnavailableException(SEM_RESPOSTA);
      }
    }
    return typeof valor === 'number' && valor < total - TOLERANCIA_DE_VALOR;
  }
}
