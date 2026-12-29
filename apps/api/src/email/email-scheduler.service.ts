import { forwardRef, Inject, Injectable, Logger } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { PrismaService } from '../prisma/prisma.service';
import { EmailService } from './email.service';
import { OrdersService } from '../orders/orders.service';
import { EtiquetaService } from '../shipping/etiqueta.service';
import { NewsletterService } from '../newsletter/newsletter.service';
import { StockAlertsService } from '../stock-alerts/stock-alerts.service';
import { isReviewRequestDue } from './review-eligibility';

const ABANDONED_CART_DELAY_MS = 2 * 60 * 60 * 1000; // 2 horas sem finalizar a compra
const ABANDONED_CART_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000; // ignora carrinhos muito antigos
/** O prazo que a página de privacidade promete. */
const TENTATIVAS_GUARDADAS_MS = 7 * 24 * 60 * 60 * 1000;

@Injectable()
export class EmailSchedulerService {
  private readonly logger = new Logger(EmailSchedulerService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly emailService: EmailService,
    @Inject(forwardRef(() => StockAlertsService))
    private readonly stockAlerts: StockAlertsService,
    // Circular de propósito: a etiqueta manda e-mail, e o varredor de e-mails
    // é quem pergunta à transportadora se o pacote já foi postado.
    @Inject(forwardRef(() => EtiquetaService))
    private readonly etiqueta: EtiquetaService,
    // Circular como os outros: a newsletter manda e-mail, e é o varredor de
    // e-mails que dispara as etapas D3 e D7.
    @Inject(forwardRef(() => NewsletterService))
    private readonly newsletter: NewsletterService,
    // Os pedidos importam o módulo de e-mail; importar o deles aqui fecharia o
    // ciclo. Buscado só na hora de usar.
    private readonly modulos: ModuleRef
  ) {}

  private async limparProtecaoDoCheckout(now: Date) {
    await this.prisma.checkoutAttempt.deleteMany({
      where: { createdAt: { lt: new Date(now.getTime() - TENTATIVAS_GUARDADAS_MS) } },
    });
    await this.prisma.checkoutLock.deleteMany({ where: { expiresAt: { lt: now } } });
  }

  async runScheduled() {
    const now = new Date();

    // Primeiro o dinheiro: pagamento avisado que o Asaas não confirmou na hora.
    await Promise.resolve()
      .then(() => this.modulos.get(OrdersService, { strict: false }).reconferirPagamentos())
      .catch((erro) => {
        this.logger.error(`Reconferência de pagamentos falhou: ${erro}`);
      });

    // Pedido postado vira "Enviado" sozinho, com o rastreio da transportadora.
    // Antes isso dependia de a lojista lembrar de voltar ao painel depois de
    // sair da agência — e quem esperava era a cliente, sem notícia, com o
    // pacote já a caminho.
    await this.etiqueta.varrerPostagens().catch((erro) => {
      this.logger.error(`Varredura de postagens falhou: ${erro}`);
    });

    // Pergunta à transportadora quais pacotes já chegaram. O pedido de avaliação
    // conta da ENTREGA: contava 3 dias da postagem, e no PAC a cliente era
    // perguntada o que achou da compra com a peça ainda no caminhão.
    await this.etiqueta.varrerEntregas(now).catch((erro) => {
      this.logger.error(`Varredura de entregas falhou: ${erro}`);
    });

    // Os códigos de tentativa do checkout só servem para a janela de minutos em
    // que são contados; a semana é para o painel e para investigar um episódio.
    await this.limparProtecaoDoCheckout(now).catch((erro) => {
      this.logger.error(`Limpeza das tentativas do checkout falhou: ${erro}`);
    });

    // O prazo depende do tipo de pedido, então a regra mora em `review-eligibility`
    // e a consulta só traz os candidatos: enviados e ainda sem convite, uma lista
    // curta por natureza.
    const reviewCandidates = await this.prisma.order.findMany({
      where: { status: 'enviado', reviewRequestSentAt: null, shippedAt: { not: null } },
      include: { items: true },
    });
    const ordersForReview = reviewCandidates.filter((order) => isReviewRequestDue(order, now));

    for (const order of ordersForReview) {
      await this.emailService.sendReviewRequest(order);
      await this.prisma.order.update({
        where: { id: order.id },
        data: { reviewRequestSentAt: now },
      });
    }

    const abandonedCarts = await this.prisma.abandonedCart.findMany({
      where: {
        // Só quem pediu para receber.
        optIn: true,
        recovered: false,
        remindedAt: null,
        updatedAt: {
          lte: new Date(now.getTime() - ABANDONED_CART_DELAY_MS),
          gte: new Date(now.getTime() - ABANDONED_CART_MAX_AGE_MS),
        },
      },
    });

    for (const cart of abandonedCarts) {
      await this.emailService.sendAbandonedCartReminder(cart);
      await this.prisma.abandonedCart.update({
        where: { id: cart.id },
        data: { remindedAt: now },
      });
    }

    // Avisos de "voltou ao estoque". Ficam aqui, e não onde o estoque muda,
    // porque o estoque sobe por três caminhos — tela de estoque, cancelamento
    // de pedido e cadastro de variação nova — e pendurar a chamada nos três
    // garante que o quarto, quando existir, seja esquecido.
    const { notified } = await this.stockAlerts.notifyRestocked().catch((err) => {
      this.logger.error(`Falha ao processar avisos de reposição: ${err}`);
      return { notified: 0 };
    });

    const newsletter = await this.newsletter.runScheduled(now).catch((err) => {
      this.logger.error(`Falha ao processar a newsletter: ${err}`);
      return { enviados: 0, pulados: 0, falhas: 0 };
    });

    this.logger.log(
      `E-mails agendados processados: ${ordersForReview.length} pedidos de avaliação, ` +
        `${abandonedCarts.length} lembretes de carrinho, ${notified} avisos de reposição, ${newsletter.enviados} e-mails de newsletter.`
    );

    return {
      reviewRequestsSent: ordersForReview.length,
      abandonedCartRemindersSent: abandonedCarts.length,
      backInStockNotified: notified,
      newsletterSent: newsletter.enviados,
    };
  }
}
