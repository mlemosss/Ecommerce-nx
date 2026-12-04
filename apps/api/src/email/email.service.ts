import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { EmailFlowService } from '../email-flow/email-flow.service';
import {
  abandonedCartTemplate,
  AbandonedCartForEmail,
  backInStockTemplate,
  stockAlertWelcomeTemplate,
  boletoExpiredTemplate,
  orderConfirmedTemplate,
  orderAwaitingPaymentTemplate,
  orderShippedTemplate,
  OrderForEmail,
  passwordSetupTemplate,
  orderRefundedTemplate,
  paymentApprovedTemplate,
  reviewRequestTemplate,
  lowRatingAlertTemplate,
  moneyAlertTemplate,
  EmailTemplate,
  newsletterBoasVindasTemplate,
  newsletterQuemSomosTemplate,
  newsletterMaisPedidasTemplate,
  CupomDeBoasVindas,
  ProdutoDaVitrine,
} from './email-templates';

const RESEND_URL = 'https://api.resend.com/emails';
const SETTINGS_ID = 'singleton';
/** Domínio canônico da loja — o mesmo que o storefront declara na tag `canonical`. */
const CANONICAL_STOREFRONT_URL = 'https://www.noexcusenx.com.br';
/** Raiz pública da API, a mesma que o Meta usa. O varredor roda sem requisição. */
const API_PUBLICA_PADRAO = 'https://noexcuse-api.vercel.app/api';

export type EtapaDaNewsletter = 'd0' | 'd3' | 'd7';
export type ResultadoDoEnvio = 'enviado' | 'desligado' | 'falhou';

@Injectable()
export class EmailService {
  private readonly logger = new Logger(EmailService.name);
  private warnedMissingKey = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly emailFlow: EmailFlowService
  ) {}

  isConfigured(): boolean {
    return Boolean(process.env.RESEND_API_KEY && process.env.RESEND_API_KEY.trim().length > 0);
  }

  /**
   * Host `.vercel.app` cai no domínio canônico. `STOREFRONT_URL` na produção
   * ainda aponta para `no-excuse-storefront.vercel.app`, e todo link de e-mail
   * saía por lá — um endereço que não é o da marca e que a própria loja declara
   * como não-canônico. Trocar a variável na Vercel continua sendo o certo.
   */
  private getStorefrontUrl(): string {
    const configured = (process.env.STOREFRONT_URL || CANONICAL_STOREFRONT_URL).replace(/\/$/, '');
    return /(^|\/\/)([^/]*\.)?vercel\.app$/i.test(configured) ? CANONICAL_STOREFRONT_URL : configured;
  }

  private async getSender(): Promise<{ storeName: string; fromName: string; fromAddress: string }> {
    const settings = await this.prisma.storeSettings.findUnique({ where: { id: SETTINGS_ID } });
    return {
      storeName: settings?.storeName || 'NO EXCUSE',
      fromName: settings?.emailFromName || 'NO EXCUSE',
      fromAddress: settings?.emailFromAddress || 'onboarding@resend.dev',
    };
  }

  /**
   * Manda uma cópia oculta do aviso de pedido para quem toca a loja.
   *
   * Serve para saber da venda pelo mesmo canal que a cliente — sem depender de
   * abrir o painel. Vai como `bcc`, e não como segundo destinatário: a cliente
   * não pode ver um endereço interno no cabeçalho do e-mail dela.
   *
   * O endereço vem só de `EMAIL_COPIA_PEDIDO` na Vercel; sem a variável (ou
   * vazia) não há cópia.
   *
   * Havia um Gmail pessoal como valor padrão aqui. O repositório é público, então
   * o endereço de quem toca a loja estava à vista de qualquer um — e, pior,
   * qualquer ambiente sem a variável (preview, máquina de dev) mandava nome,
   * itens e total de pedido para essa caixa. Sem padrão, esquecer de configurar
   * resulta em não receber a cópia, e não em entregá-la a quem não deve.
   */
  private copiaDoPedido(): string[] {
    const destino = (process.env.EMAIL_COPIA_PEDIDO ?? '').trim();
    return destino ? [destino] : [];
  }

  private async dispatch(
    to: string,
    template: EmailTemplate,
    options: { copiaOculta?: string[]; cabecalhos?: Record<string, string> } = {}
  ): Promise<boolean> {
    const apiKey = process.env.RESEND_API_KEY;
    if (!apiKey) {
      if (!this.warnedMissingKey) {
        this.logger.warn('RESEND_API_KEY não configurada — envio de e-mails desativado (no-op).');
        this.warnedMissingKey = true;
      }
      return false;
    }

    try {
      const { fromName, fromAddress } = await this.getSender();
      const res = await fetch(RESEND_URL, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: `${fromName} <${fromAddress}>`,
          to: [to],
          ...(options.copiaOculta?.length ? { bcc: options.copiaOculta } : {}),
          subject: template.subject,
          html: template.html,
          ...(options.cabecalhos ? { headers: options.cabecalhos } : {}),
        }),
      });
      if (!res.ok) {
        const body = await res.text().catch(() => '');
        this.logger.error(`Falha ao enviar e-mail via Resend (status ${res.status}): ${body}`);
        return false;
      } else {
        const body = await res.json().catch(() => ({}));
        this.logger.log(`E-mail enviado via Resend (id ${body?.id ?? '?'}) para ${to}: "${template.subject}"`);
        return true;
      }
    } catch (err) {
      this.logger.error(`Erro ao enviar e-mail via Resend: ${err instanceof Error ? err.message : err}`);
      return false;
    }
  }

  private async sendIfEnabled(
    stepKey: string,
    to: string,
    template: EmailTemplate,
    options: { copiaOculta?: string[] } = {}
  ): Promise<void> {
    try {
      const enabled = await this.emailFlow.isEnabled(stepKey);
      if (!enabled) return;
      await this.dispatch(to, template, options);
    } catch (err) {
      this.logger.error(
        `Erro ao processar envio de e-mail (${stepKey}): ${err instanceof Error ? err.message : err}`
      );
    }
  }

  async sendOrderConfirmed(
    order: OrderForEmail & { customerEmail: string },
    options: { paid?: boolean } = {}
  ): Promise<void> {
    const { storeName } = await this.getSender();
    const template = orderConfirmedTemplate(storeName, this.getStorefrontUrl(), order, options);
    await this.sendIfEnabled('pedido_confirmado', order.customerEmail, template, {
      copiaOculta: this.copiaDoPedido(),
    });
  }

  /**
   * "Falta o pagamento" — substitui a confirmação enquanto ninguém pagou.
   *
   * Usa a mesma preferência de `pedido_confirmado`: para a lojista é o mesmo
   * aviso de pedido novo, só que na etapa em que ele de fato está.
   */
  async sendOrderAwaitingPayment(
    order: OrderForEmail & { customerEmail: string }
  ): Promise<void> {
    const { storeName } = await this.getSender();
    const template = orderAwaitingPaymentTemplate(storeName, this.getStorefrontUrl(), order);
    await this.sendIfEnabled('pedido_confirmado', order.customerEmail, template, {
      copiaOculta: this.copiaDoPedido(),
    });
  }

  async sendPaymentApproved(order: OrderForEmail & { customerEmail: string }): Promise<void> {
    const { storeName } = await this.getSender();
    const template = paymentApprovedTemplate(storeName, this.getStorefrontUrl(), order);
    // Pagamento aprovado é o aviso que a lojista mais precisa ver: é a hora de
    // separar a peça.
    await this.sendIfEnabled('pagamento_aprovado', order.customerEmail, template, {
      copiaOculta: this.copiaDoPedido(),
    });
  }

  /**
   * Aviso de estorno.
   *
   * O prazo é o assunto do e-mail inteiro: dinheiro de cartão leva até dez dias
   * úteis para aparecer na fatura, e é nesses dez dias que a cliente escreve
   * "cadê meu dinheiro" — cada vez mais brava, porque ninguém avisou.
   */
  async sendOrderRefunded(order: OrderForEmail & { customerEmail: string }): Promise<void> {
    const { storeName } = await this.getSender();
    const template = orderRefundedTemplate(storeName, this.getStorefrontUrl(), order);
    await this.sendIfEnabled('pedido_estornado', order.customerEmail, template);
  }

  /**
   * O cupom de recuperação vem das Configurações e é opcional: sem ele o
   * e-mail sai como aviso de cancelamento, sem oferta. Anunciar um código que
   * o lojista não criou é pior do que não anunciar nada — a pessoa digita e
   * leva "cupom inválido" justamente no momento em que voltou.
   */
  async sendBoletoExpired(order: OrderForEmail & { customerEmail: string }): Promise<void> {
    const { storeName } = await this.getSender();
    const settings = await this.prisma.storeSettings.findUnique({ where: { id: SETTINGS_ID } });
    const code = settings?.winbackCouponCode?.trim();
    const percent = settings?.winbackCouponPercent ?? 0;
    const coupon = code && percent > 0 ? { code: code.toUpperCase(), percent } : null;

    const template = boletoExpiredTemplate(storeName, this.getStorefrontUrl(), order, coupon);
    await this.sendIfEnabled('boleto_vencido', order.customerEmail, template);
  }

  /**
   * Agradecimento imediato de quem pediu aviso. O cupom vem das Configurações
   * e é o mesmo campo do e-mail de boleto vencido — a lojista escolhe um código
   * de recuperação e ele serve para os dois momentos.
   */
  async sendStockAlertWelcome(data: {
    email: string;
    productName: string;
    color: string;
    size: string;
    outras: { name: string; slug: string; price: number }[];
  }): Promise<void> {
    const { storeName } = await this.getSender();
    const settings = await this.prisma.storeSettings.findUnique({ where: { id: SETTINGS_ID } });
    const code = settings?.stockAlertCouponCode?.trim();
    const percent = settings?.stockAlertCouponPercent ?? 0;
    const coupon = code && percent > 0 ? { code: code.toUpperCase(), percent } : null;

    const template = stockAlertWelcomeTemplate(storeName, this.getStorefrontUrl(), {
      ...data,
      coupon,
    });
    await this.dispatch(data.email, template);
  }

  /**
   * Avisa a equipe de uma avaliação baixa. Aviso interno, não etapa do fluxo da
   * cliente: não passa por `sendIfEnabled`, porque desligar "pedido de avaliação"
   * não pode silenciar o alerta de quem já avaliou mal.
   *
   * Vai para os mesmos endereços da cópia dos pedidos (`EMAIL_COPIA_PEDIDO`).
   * Sem eles ninguém é avisado, e isso fica no log em vez de passar calado.
   */
  /**
   * Dinheiro que pede decisão humana (chargeback, estorno fora do painel,
   * pagamento em pedido cancelado ou sem pedido). Mesmos destinatários do aviso
   * de avaliação baixa, e não passa pelo liga/desliga do fluxo: é aviso interno.
   */
  async sendMoneyAlert(data: { titulo: string; linhas: string[] }): Promise<void> {
    const equipe = this.copiaDoPedido();
    if (equipe.length === 0) {
      this.logger.warn(
        `Alerta de dinheiro "${data.titulo}" sem destino: EMAIL_COPIA_PEDIDO não está definida.`
      );
      return;
    }
    const { storeName } = await this.getSender();
    const template = moneyAlertTemplate(storeName, this.getStorefrontUrl(), data);
    for (const destino of equipe) {
      await this.dispatch(destino, template);
    }
  }

  async sendLowRatingAlert(data: {
    productName: string;
    customerName: string;
    orderNumber: string | null;
    rating: number;
    comment: string;
  }): Promise<void> {
    const equipe = this.copiaDoPedido();
    if (equipe.length === 0) {
      this.logger.warn(
        'Avaliação baixa recebida, mas EMAIL_COPIA_PEDIDO não está definida: ninguém foi avisado.'
      );
      return;
    }
    const { storeName } = await this.getSender();
    const template = lowRatingAlertTemplate(storeName, this.getStorefrontUrl(), data);
    for (const destino of equipe) {
      await this.dispatch(destino, template);
    }
  }

  /**
   * Aviso de reposicao. Nao passa pelo sendIfEnabled: a pessoa pediu este
   * e-mail especificamente, e desligar deixaria a loja com o endereco dela sem
   * nunca cumprir o que prometeu na tela.
   */
  async sendBackInStock(data: {
    email: string;
    productName: string;
    slug: string;
    color: string;
    size: string;
  }): Promise<void> {
    const { storeName } = await this.getSender();
    const template = backInStockTemplate(storeName, this.getStorefrontUrl(), data);
    await this.dispatch(data.email, template);
  }

  async sendOrderShipped(order: OrderForEmail & { customerEmail: string }): Promise<void> {
    const { storeName } = await this.getSender();
    const template = orderShippedTemplate(storeName, this.getStorefrontUrl(), order);
    await this.sendIfEnabled('pedido_enviado', order.customerEmail, template);
  }

  async sendReviewRequest(order: OrderForEmail & { customerEmail: string }): Promise<void> {
    const { storeName } = await this.getSender();
    const template = reviewRequestTemplate(storeName, this.getStorefrontUrl(), order);
    await this.sendIfEnabled('pedido_avaliacao', order.customerEmail, template);
  }

  /**
   * Não passa pelo `sendIfEnabled`: os outros e-mails são marketing/aviso e o
   * lojista pode desligar. Este é o único caminho para a pessoa concluir o
   * cadastro — desligar deixaria o cliente sem saída.
   */
  async sendPasswordSetup(data: { email: string; name: string; token: string }): Promise<void> {
    const { storeName } = await this.getSender();
    const template = passwordSetupTemplate(storeName, this.getStorefrontUrl(), data);
    await this.dispatch(data.email, template);
  }

  async sendAbandonedCartReminder(
    cart: AbandonedCartForEmail & { email: string; id?: string }
  ): Promise<void> {
    const { storeName } = await this.getSender();
    const template = abandonedCartTemplate(storeName, this.getStorefrontUrl(), cart);
    await this.sendIfEnabled('carrinho_abandonado', cart.email, template);
  }

  /**
   * Uma etapa da newsletter. Diferente dos outros envios, devolve o resultado:
   * quem chama precisa saber se avança a inscrita (enviado ou etapa desligada)
   * ou se tenta de novo na próxima rodada (falhou). Etapa desligada avança — se
   * ficasse parada, religar o interruptor dispararia meses de D3 atrasado.
   */
  async sendNewsletter(
    etapa: EtapaDaNewsletter,
    to: string,
    d: { token: string; cupom: CupomDeBoasVindas | null; produtos?: ProdutoDaVitrine[] }
  ): Promise<ResultadoDoEnvio> {
    if (!(await this.emailFlow.isEnabled(`newsletter_${etapa}`))) return 'desligado';

    const { storeName } = await this.getSender();
    const url = this.getStorefrontUrl();
    const descadastroUrl = `${url}/descadastro?t=${encodeURIComponent(d.token)}`;
    // Percentual inválido (NaN, <= 0) vira "sem cupom": o e-mail não promete desconto quebrado.
    const cupom =
      d.cupom && Number.isFinite(d.cupom.percent) && d.cupom.percent > 0 ? d.cupom : null;

    let template: EmailTemplate;
    if (etapa === 'd0') {
      template = newsletterBoasVindasTemplate(storeName, url, { cupom, descadastroUrl });
    } else if (etapa === 'd3') {
      const settings = await this.prisma.storeSettings.findUnique({ where: { id: SETTINGS_ID } });
      template = newsletterQuemSomosTemplate(storeName, url, {
        cupom,
        descadastroUrl,
        titulo: settings?.aboutHeadline ?? null,
        texto: settings?.aboutBody ?? null,
      });
    } else {
      template = newsletterMaisPedidasTemplate(storeName, url, {
        cupom,
        descadastroUrl,
        produtos: d.produtos ?? [],
      });
    }

    // Gmail e Yahoo esperam descadastro de um clique em e-mail de marketing.
    // O POST vai direto para a API (a página da loja não recebe POST).
    const api = (process.env.API_PUBLIC_URL || API_PUBLICA_PADRAO).replace(/\/+$/, '');
    const cabecalhos = {
      'List-Unsubscribe': `<${api}/newsletter/descadastro/um-clique?t=${encodeURIComponent(d.token)}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    };

    return (await this.dispatch(to, template, { cabecalhos })) ? 'enviado' : 'falhou';
  }
}
