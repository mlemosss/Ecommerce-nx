import { timingSafeEqual } from 'crypto';
import { Body, Controller, Headers, Logger, Post, UnauthorizedException } from '@nestjs/common';
import { Public } from '../auth/public.decorator';
import { OrdersService } from '../orders/orders.service';
import { SalesService } from '../sales/sales.service';
import { saleIdFromReference } from '../sales/sale-rules';

const PAID_EVENTS = new Set(['PAYMENT_CONFIRMED', 'PAYMENT_RECEIVED']);
const CANCELLED_EVENTS = new Set([
  'PAYMENT_REFUNDED',
  'PAYMENT_DELETED',
  'PAYMENT_CHARGEBACK_REQUESTED',
]);
/**
 * Boleto/Pix vencido sem pagamento. Sem isto o pedido ficava em "aguardando
 * pagamento" para sempre, sujando o painel. Fica separado dos demais porque
 * vencimento não é estorno: ele só afirma que aquele boleto não foi pago, e
 * pedido já pago ou enviado não pode ser cancelado por causa dele. Se o cliente
 * pagar em atraso, o evento de recebimento chega depois e devolve para "pago".
 */
const EXPIRED_EVENT = 'PAYMENT_OVERDUE';
/** O cartão não passou, e só se soube depois da resposta do checkout. */
const CARD_REFUSED_EVENTS = new Set([
  'PAYMENT_CREDIT_CARD_CAPTURE_REFUSED',
  'PAYMENT_CREDIT_CARD_THREE_D_SECURE_CHALLENGE_FAILED',
  'PAYMENT_REPROVED_BY_RISK_ANALYSIS',
]);

/** Comparação em tempo constante: `!==` entrega o token aos poucos, pelo relógio. */
function mesmoToken(recebido: string | undefined, esperado: string): boolean {
  const a = Buffer.from(recebido ?? '');
  const b = Buffer.from(esperado);
  return a.length === b.length && timingSafeEqual(a, b);
}

interface AsaasWebhookBody {
  id?: string;
  event: string;
  payment?: { id: string; externalReference?: string | null };
}

@Controller('webhooks')
export class WebhooksController {
  private readonly logger = new Logger(WebhooksController.name);

  constructor(
    private readonly ordersService: OrdersService,
    private readonly salesService: SalesService
  ) {}

  @Public()
  @Post('asaas')
  async handleAsaas(
    @Headers('asaas-access-token') token: string | undefined,
    @Body() body: AsaasWebhookBody
  ) {
    // Falha fechada. Antes, sem a variável definida a validação era pulada
    // inteira e qualquer um podia marcar pedido como pago — o que hoje também
    // movimenta estoque. Sem token configurado, ninguém entra.
    const expectedToken = process.env.ASAAS_WEBHOOK_TOKEN;
    if (!expectedToken) {
      this.logger.error(
        'ASAAS_WEBHOOK_TOKEN não configurada: webhook do Asaas recusado. ' +
          'Defina a variável na API e o mesmo valor no painel do Asaas.'
      );
      throw new UnauthorizedException('Webhook não configurado');
    }
    if (!mesmoToken(token, expectedToken)) {
      throw new UnauthorizedException('Token de webhook inválido');
    }

    const paymentId = body.payment?.id;
    const handled =
      PAID_EVENTS.has(body.event) ||
      body.event === EXPIRED_EVENT ||
      CANCELLED_EVENTS.has(body.event) ||
      CARD_REFUSED_EVENTS.has(body.event);

    if (paymentId && handled) {
      const reference = body.payment?.externalReference ?? undefined;

      // Venda rapida (balcao) ou pedido do site? O prefixo `sale:` diz; sem ele,
      // a cobranca ainda pode ser de uma venda cujo vinculo ja foi gravado.
      const isSale =
        saleIdFromReference(reference) !== null ||
        (await this.salesService.existsByAsaasPaymentId(paymentId));

      if (isSale) {
        if (PAID_EVENTS.has(body.event)) {
          await this.salesService.markPaidByAsaasPaymentId(paymentId, reference);
        } else if (body.event === EXPIRED_EVENT) {
          // Fatura de cartao vencida costuma continuar pagavel, e venda pendente nao
          // segura estoque: cancelar aqui faria um pagamento tardio cair em venda
          // cancelada. Fica aguardando; quem decide cancelar e a dona, pelo Historico.
          this.logger.warn(
            `Cobrança ${paymentId} vencida (referência: ${reference ?? 'nenhuma'}): venda com link vencido; ` +
              'continua aguardando pagamento; cancele pelo Histórico se não for mais pagar.'
          );
        } else if (CANCELLED_EVENTS.has(body.event)) {
          await this.salesService.markCancelledByAsaasPaymentId(paymentId, reference);
        }
      } else if (PAID_EVENTS.has(body.event)) {
        // O externalReference (id do pedido) vai junto: é a rede para o caso de o
        // vínculo não ter sido gravado no checkout.
        await this.ordersService.markPaidByAsaasPaymentId(paymentId, reference);
      } else if (body.event === EXPIRED_EVENT) {
        await this.ordersService.markCancelledByAsaasPaymentId(paymentId, { expired: true });
      } else if (CANCELLED_EVENTS.has(body.event)) {
        await this.ordersService.markCancelledByAsaasPaymentId(paymentId, {
          event: body.event,
        });
      } else if (CARD_REFUSED_EVENTS.has(body.event)) {
        await this.ordersService.cartaoNaoAprovado(paymentId, {
          event: body.event,
          eventId: body.id,
          externalReference: reference,
        });
      }
    }

    return { received: true };
  }
}
