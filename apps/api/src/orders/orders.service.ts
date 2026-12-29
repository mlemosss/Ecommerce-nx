import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import { isIPv4 } from 'net';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  ASAAS_PAID_STATUSES,
  AsaasDeviceInfo,
  AsaasRecusou,
  AsaasService,
} from '../asaas/asaas.service';
import {
  ASAAS_DEVOLVIDO,
  LiberacaoDoPedido,
  TOLERANCIA_DE_VALOR,
} from '../checkout-protecao/liberacao.service';
import { descreverMotivos, Motivo } from '../checkout-protecao/motivos';
import { ProtecaoDoCheckout, tresDSLigado } from '../checkout-protecao/protecao.service';
import { enderecoDaLoja } from '../common/endereco-da-loja';
import { vencimentoDaCobranca } from './vencimento';
import { CouponsService } from '../coupons/coupons.service';
import { EmailService } from '../email/email.service';
import { AbandonedCartService } from '../abandoned-cart/abandoned-cart.service';
import { MetaCapiService } from '../meta/meta-capi.service';
import { effectivePrice } from '../products/pricing';
import { discountPercentFor, parseTiers } from '../products/progressive-discount';
import { SettingsService } from '../settings/settings.service';
import { resolverParcelas } from './parcelas';
import { ShippingService } from '../shipping/shipping.service';

/** Valor para texto de alerta. Não lança: alerta não pode derrubar webhook. */
function reais(valor: number | null | undefined): string {
  return typeof valor === 'number' ? `R$ ${valor.toFixed(2).replace('.', ',')}` : 'valor não informado';
}
import { CreateOrderDto, FindOrdersQueryDto, UpdateOrderStatusDto } from './dto/order.dto';

const BILLING_TYPE: Record<CreateOrderDto['paymentMethod'], 'PIX' | 'CREDIT_CARD' | 'BOLETO'> = {
  pix: 'PIX',
  cartao: 'CREDIT_CARD',
  boleto: 'BOLETO',
};

/**
 * Frete padrão quando nem as Configurações respondem. Espelha o `@default` de
 * `StoreSettings.shippingFee`, que é o que a loja cobra sem cotação.
 */
const DEFAULT_STANDARD_SHIPPING = 19.9;

/**
 * Deploy da versão que passou a movimentar estoque. Pedidos anteriores nunca
 * tiveram baixa, então devolver estoque ao cancelá-los inventaria peças que
 * nunca saíram: para eles não se movimenta nada.
 */
const STOCK_TRACKED_SINCE = new Date('2026-08-06T15:37:00.000Z');

/**
 * A partir daqui o estoque sai no **pagamento**, não na criação do pedido.
 *
 * `POST /orders` é público (é o checkout da loja), então debitar na criação dava
 * a qualquer visitante anônimo um jeito de zerar o estoque de todas as variações
 * — bastava ler `GET /catalog/products`, que publica o saldo, e pedir a
 * quantidade exata. Com a baixa no pagamento, ninguém sem token mexe em estoque.
 *
 * Pedidos criados na janela entre as duas datas nasceram na versão que debitava
 * na criação: eles seguram estoque mesmo enquanto aguardam pagamento, e por isso
 * não podem ser debitados de novo ao serem pagos.
 */
const DEBIT_ON_PAYMENT_SINCE = new Date('2026-08-06T23:55:00.000Z');

/** Status em que o pedido segura estoque, no modelo novo. */
const DEBITED_STATUSES = new Set(['pago', 'enviado']);

/**
 * Cobranças que ainda dá para pagar — lista branca, não lista negra.
 *
 * Era o contrário: uma lista de status "mortos", e tudo que não estivesse nela
 * era adotado como segunda via. Lista negra erra para o lado perigoso. Faltava
 * `OVERDUE` (fatura vencida: a cliente clicaria num link morto, e a adoção é
 * definitiva — `ensureOpenPayment` nunca reconsidera) e faltavam os status
 * pagos, o que é pior: o caso que a função existe para resolver é "a criação
 * deu certo e a resposta se perdeu", e o passo seguinte natural é a cliente ter
 * pago aquela cobrança. Adotá-la como pendente mandava quem já pagou para uma
 * fatura de novo.
 *
 * Com lista branca, status desconhecido não é adotado — o pior caso vira uma
 * cobrança a mais, não uma cliente cobrada duas vezes.
 */
const REUSABLE_ASAAS_STATUSES = new Set(['PENDING', 'AWAITING_RISK_ANALYSIS']);

/** Cobranças que ainda recebem dinheiro, e por isso são apagadas no cancelamento. */
const CANCELAVEIS_NO_ASAAS = new Set(['PENDING', 'OVERDUE', 'AWAITING_RISK_ANALYSIS']);

/**
 * O que fazer quando a peça não está mais lá na hora de dar baixa.
 *
 * `recusar` — derruba a operação. É o certo quando ainda dá para desfazer:
 * a lojista marcando um pedido como pago na mão prefere o erro a um estoque
 * que mente.
 *
 * `zerar` — baixa o que houver e segue. É o certo quando o dinheiro **já
 * entrou**. Recusar aí não devolve a peça nem o pagamento: só deixa o pedido
 * preso em "aguardando" com o valor na conta, invisível para as duas partes.
 */
type FaltaDeEstoque = 'recusar' | 'zerar';

/**
 * Peça paga acima do saldo: o estoque ficou negativo e a equipe precisa saber.
 *
 * `moveStock` devolve a lista em vez de mandar o e-mail ele mesmo porque roda
 * dentro de `$transaction`: e-mail ali seguraria a conexão do banco esperando
 * a rede e, se a transação caísse depois, avisaria de uma venda que não houve.
 * Quem chamou manda o aviso depois do commit.
 */
interface FaltaRegistrada {
  produto: string;
  cor: string;
  tamanho: string;
  pagas: number;
  havia: number;
}

/**
 * Quantas peças faltam para entregar ESTE pedido. `pagas - havia` exagerava
 * quando o saldo já estava negativo (outro pedido já devia peças): saldo -2 e
 * 3 pagas davam "faltam 5", mas este pedido só deixa de receber 3 — as outras
 * 2 são do pedido anterior, que já foi avisado.
 */
function pecasFaltando(pagas: number, havia: number): number {
  return Math.min(pagas, pagas - Math.max(havia, 0));
}

interface StockItem {
  productId: string;
  productName: string;
  color: string;
  size: string;
  quantity: number;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Token do link de avaliação. 32 caracteres hexadecimais de `randomUUID`, que é
 * criptograficamente aleatório — `Math.random` não serve aqui, porque quem
 * adivinhasse um token conseguiria escrever avaliação em pedido alheio.
 */
function generateReviewToken(): string {
  return randomUUID().replace(/-/g, '');
}

function generateOrderNumber(): string {
  return `NE${Math.floor(100000 + Math.random() * 900000)}`;
}

/** Quanto o primeiro envio pode levar cobrando antes de o segundo desistir dele. */
const PRAZO_DE_PROCESSAMENTO_MS = 2 * 60 * 1000;

const JA_PROCESSANDO =
  'Seu pedido já está sendo processado. Aguarde um instante antes de tentar de novo.';

/** O banco não aprovou o cartão: é o que conta como recusa na proteção do checkout. */
class CartaoRecusado extends BadRequestException {}

/** O Asaas espera pouco pela resposta do webhook: consultar não pode gastar tudo. */
const PRAZO_NO_WEBHOOK_MS = 3000;

const RECONFERIR = 'reconferir:';
const RECONFERIR_POR_MS = 3 * 24 * 60 * 60 * 1000;

function onlyDigits(value: string): string {
  return value.replace(/\D/g, '');
}

/** "2026-08-06" vira 2026-08-07T00:00 (limite exclusivo, cobre o dia todo);
 * uma data com hora é usada como veio. */
function endOfDayIfDateOnly(value: string): Date {
  const date = new Date(value);
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    date.setUTCDate(date.getUTCDate() + 1);
  }
  return date;
}

@Injectable()
export class OrdersService {
  private readonly logger = new Logger(OrdersService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly asaas: AsaasService,
    private readonly coupons: CouponsService,
    private readonly settings: SettingsService,
    private readonly shipping: ShippingService,
    private readonly emailService: EmailService,
    private readonly abandonedCart: AbandonedCartService,
    private readonly metaCapi: MetaCapiService,
    private readonly protecao: ProtecaoDoCheckout,
    private readonly liberacao: LiberacaoDoPedido
  ) {}

  findAll(query: FindOrdersQueryDto = {}) {
    const createdAt: Prisma.DateTimeFilter = {};
    if (query.from) createdAt.gte = new Date(query.from);
    // Data sem hora ("2026-08-06") vira o dia inteiro: filtra até o fim dele.
    if (query.to) createdAt.lt = endOfDayIfDateOnly(query.to);

    const q = query.q?.trim();

    return this.prisma.order.findMany({
      where: {
        ...(query.status ? { status: query.status } : {}),
        // Só o pago pode ser postado: nos outros não há o que revisar.
        ...(query.revisao ? { reviewStatus: query.revisao, status: 'pago' } : {}),
        ...(query.from || query.to ? { createdAt } : {}),
        ...(q
          ? {
              OR: [
                { orderNumber: { contains: q, mode: 'insensitive' } },
                { customerName: { contains: q, mode: 'insensitive' } },
                { customerEmail: { contains: q, mode: 'insensitive' } },
              ],
            }
          : {}),
      },
      include: { items: true },
      orderBy: { createdAt: 'desc' },
      ...(query.limit ? { take: query.limit } : {}),
    });
  }


  /**
   * Movimenta o estoque das variações de um pedido. 'saida' é a venda, 'entrada'
   * é a devolução (cancelamento ou exclusão do pedido).
   *
   * A saída usa update condicional (`stock >= quantity`): se duas compras
   * simultâneas disputarem a última peça, só uma consegue baixar. O que
   * acontece com a outra depende de `quandoFalta`.
   */
  private async moveStock(
    tx: Prisma.TransactionClient,
    items: StockItem[],
    direction: 'saida' | 'entrada',
    quandoFalta: FaltaDeEstoque = 'recusar'
  ): Promise<FaltaRegistrada[]> {
    const faltas: FaltaRegistrada[] = [];
    for (const item of items) {
      const variant = await this.findVariantForItem(tx, item);
      // Sem variação correspondente (produto apagado, cor/tamanho renomeado) não
      // há o que movimentar — e isso não é motivo para derrubar a venda. Mas
      // `findVariantForItem` já gritou no log: estoque que para de se mover
      // calado é pior que estoque errado, porque ninguém vai procurar.
      if (!variant) continue;

      if (direction === 'entrada') {
        await tx.productVariant.update({
          where: { id: variant.id },
          data: { stock: { increment: item.quantity } },
        });
        continue;
      }

      const { count } = await tx.productVariant.updateMany({
        where: { id: variant.id, stock: { gte: item.quantity } },
        data: { stock: { decrement: item.quantity } },
      });
      if (count > 0) continue;

      if (quandoFalta === 'recusar') {
        throw new ConflictException(
          `Estoque insuficiente para ${item.productName} (${item.color}/${item.size}).`
        );
      }

      // Venda acima do estoque. Debita a quantidade INTEIRA, deixando o saldo
      // negativo, e grita no log.
      //
      // Zerar em vez de negativar parecia mais limpo e não era: a devolução
      // (cancelamento, estorno, exclusão do pedido) credita `item.quantity`
      // cheio. Estoque 1, pedido pago de 3: zerava, e o estorno devolvia 3 —
      // a loja passava a anunciar 3 peças que não existem, cada uma capaz de
      // repetir o mesmo caminho. O erro se multiplicava a cada estorno.
      //
      // Negativo é assimetria nenhuma e, de quebra, é o aviso mais honesto que
      // existe: "-2" no painel quer dizer duas peças devendo.
      await tx.productVariant.update({
        where: { id: variant.id },
        data: { stock: { decrement: item.quantity } },
      });
      this.logger.error(
        `VENDA ACIMA DO ESTOQUE: ${item.productName} (${item.color}/${item.size}) — ` +
          `pagas ${item.quantity}, havia ${variant.stock}. ` +
          `Faltam ${pecasFaltando(item.quantity, variant.stock)} peças para entregar este pedido.`
      );
      // O log sozinho não bastava: ninguém lê o log da Vercel, e a mala (que
      // não baixa estoque) deixa duas clientes pagarem a última peça. A falta
      // volta para quem chamou, que avisa a equipe depois do commit.
      faltas.push({
        produto: item.productName,
        cor: item.color,
        tamanho: item.size,
        pagas: item.quantity,
        havia: variant.stock,
      });
    }
    return faltas;
  }

  /**
   * A variação que o item do pedido aponta — pela cor/tamanho gravados no
   * momento da compra.
   *
   * O item do pedido guarda cor e tamanho como TEXTO, copiados do catálogo na
   * hora da compra. A variação, no banco, tem o texto dela. Enquanto os dois
   * forem iguais, caractere por caractere, a baixa funciona. Renomear "preto"
   * para "Preto" no painel rompe o vínculo de todos os pedidos abertos daquela
   * cor — e o código anterior respondia com um `continue` calado: o pagamento
   * entrava, o pedido virava "pago", e a peça seguia anunciada como disponível.
   * Nada no painel dizia o que havia acontecido.
   *
   * Então: casa exato primeiro. Se não achar, tenta ignorando maiúsculas e
   * acentuação de capitalização, que é o caso real — e só aceita se houver UMA
   * candidata. Duas variações que diferem apenas no caixa são ambíguas, e
   * chutar qual delas debitar é pior que não debitar.
   */
  private async findVariantForItem(
    tx: Prisma.TransactionClient,
    item: StockItem
  ): Promise<{ id: string; stock: number } | null> {
    const exata = await tx.productVariant.findFirst({
      where: { productId: item.productId, color: item.color, size: item.size },
      select: { id: true, stock: true },
    });
    if (exata) return exata;

    const candidatas = await tx.productVariant.findMany({
      where: {
        productId: item.productId,
        color: { equals: item.color, mode: 'insensitive' },
        size: { equals: item.size, mode: 'insensitive' },
      },
      select: { id: true, stock: true },
    });

    if (candidatas.length === 1) {
      this.logger.warn(
        `ESTOQUE: ${item.productName} (${item.color}/${item.size}) não casou exato com ` +
          'nenhuma variação; casou ignorando maiúsculas. A cor ou o tamanho foi renomeado ' +
          'depois deste pedido — confira o catálogo.'
      );
      return candidatas[0];
    }

    this.logger.error(
      `ESTOQUE NÃO MOVIMENTADO: ${item.productName} (${item.color}/${item.size}) do produto ` +
        `${item.productId} não tem variação correspondente` +
        (candidatas.length > 1
          ? ` (${candidatas.length} variações diferem só no caixa das letras — ambíguo, ` +
            'nenhuma foi debitada).'
          : ' (produto apagado, ou cor/tamanho renomeado).') +
        ' O saldo desta peça no painel está errado e precisa de ajuste manual.'
    );
    return null;
  }

  private tracksStock(order: { createdAt: Date }): boolean {
    return order.createdAt.getTime() >= STOCK_TRACKED_SINCE.getTime();
  }

  /** O pedido segura estoque neste status? */
  private holdsStock(order: { createdAt: Date }, status: string): boolean {
    if (!this.tracksStock(order)) return false;
    // Janela da versão que debitava na criação: segura estoque até ser cancelado.
    if (order.createdAt.getTime() < DEBIT_ON_PAYMENT_SINCE.getTime()) {
      return status !== 'cancelado';
    }
    return DEBITED_STATUSES.has(status);
  }

  /**
   * Ajusta o uso do cupom quando a mudança de status muda se o pedido vale.
   *
   * A janela é a mesma do estoque (`pago`/`enviado`): enquanto o pedido segura
   * a peça, ele também consome um uso do cupom. Antes o uso era contado na
   * criação do pedido e nunca devolvido — e `POST /orders` é público, então
   * qualquer pessoa queimava o `usageLimit` de um cupom criando pedidos que
   * nunca pagaria, sem precisar de token nenhum. Um cupom de 50 usos morria em
   * minutos com 3 vendas reais.
   *
   * Os três caminhos que mexem em status (webhook de pagamento, webhook de
   * cancelamento e a tela do admin) passam por aqui, para não divergirem.
   */
  private async syncCouponUsage(
    tx: Prisma.TransactionClient,
    order: { couponCode: string | null; status: string },
    nextStatus: string
  ) {
    if (!order.couponCode) return;

    const before = DEBITED_STATUSES.has(order.status);
    const after = DEBITED_STATUSES.has(nextStatus);
    if (before === after) return;

    await tx.coupon.updateMany({
      // Na devolução, o `gt: 0` evita contagem negativa se algo já tiver
      // zerado o contador por fora.
      where: after ? { code: order.couponCode } : { code: order.couponCode, usageCount: { gt: 0 } },
      data: after ? { usageCount: { increment: 1 } } : { usageCount: { decrement: 1 } },
    });
  }

  /** Ajusta o estoque quando a mudança de status muda quem segura a peça. */
  private async syncStock(
    tx: Prisma.TransactionClient,
    order: { createdAt: Date; status: string; items: StockItem[] },
    nextStatus: string,
    quandoFalta: FaltaDeEstoque = 'recusar'
  ): Promise<FaltaRegistrada[]> {
    const before = this.holdsStock(order, order.status);
    const after = this.holdsStock(order, nextStatus);
    if (before === after) return [];
    return this.moveStock(tx, order.items, after ? 'saida' : 'entrada', quandoFalta);
  }

  /**
   * Confere disponibilidade sem escrever nada e devolve os itens já com o preço
   * do catálogo. A conferência é só um aviso antecipado: a baixa de verdade
   * acontece no pagamento.
   */
  private async priceItems(tx: Prisma.TransactionClient, items: CreateOrderDto['items']) {
    const priced: {
      productId: string;
      productName: string;
      size: string;
      color: string;
      quantity: number;
      unitPrice: number;
      unitCost: number;
    }[] = [];

    for (const item of items) {
      const variant = await tx.productVariant.findFirst({
        where: { productId: item.productId, color: item.color, size: item.size },
        select: {
          stock: true,
          price: true,
          costPrice: true,
          product: {
            select: { name: true, price: true, compareAtPrice: true, active: true, costPrice: true },
          },
        },
      });

      if (!variant) {
        // Variação que não existe é recusada, não cobrada.
        //
        // Antes isto caía num fallback que cobrava o preço do produto e seguia
        // sem conferir estoque. Como a vitrine oferecia o produto cartesiano
        // cor × tamanho, 47 das 97 combinações do catálogo não existiam — e
        // cada uma virava pedido pago de uma peça que a loja não tem. O
        // `moveStock` depois também pulava o item, então nem no estoque
        // aparecia.
        const product = await tx.product.findUnique({
          where: { id: item.productId },
          select: { name: true, active: true },
        });
        throw new BadRequestException(
          !product || !product.active
            ? `Produto indisponível: ${item.productName}`
            : `${product.name} não está disponível em ${item.color} / ${item.size}. ` +
              'Escolha outra cor ou tamanho.'
        );
      }

      if (!variant.product.active) {
        throw new BadRequestException(`Produto indisponível: ${variant.product.name}`);
      }
      if (variant.stock < item.quantity) {
        throw new ConflictException(
          `Estoque insuficiente para ${variant.product.name} (${item.color}/${item.size}).`
        );
      }

      priced.push({
        productId: item.productId,
        productName: variant.product.name,
        size: item.size,
        color: item.color,
        quantity: item.quantity,
        // Mesma função que o catálogo usa: em promoção vale o preço promocional
        // do produto; fora dela, o preço da variação quando existe.
        unitPrice: effectivePrice(variant.product, variant.price),
        // O custo de hoje fica gravado: é o CMV deste pedido para sempre.
        unitCost: variant.costPrice ?? variant.product.costPrice,
      });
    }

    return priced;
  }

  /**
   * Confere o frete que veio do checkout contra uma cotação nova.
   *
   * O valor chega do cliente porque é a transportadora que ele escolheu. Aceitar
   * sem conferir deixava forçar frete zero. A regra: acima do valor de frete
   * grátis, zero; senão, o valor só passa se bater com alguma opção cotada
   * agora — caso contrário vale a mais barata.
   *
   * Se a cotação falhar (token vencido, transportadora fora do ar), vale o frete
   * padrão das Configurações — o mesmo que o checkout já cobra e anuncia nessa
   * situação ("Usaremos o frete padrão"). A venda continua possível; o que deixou
   * de valer é o número que vem no corpo da requisição.
   *
   * Antes, sem cotação, o servidor aceitava o `shipping` do cliente. O token do
   * Melhor Envio vence, e enquanto ele estava vencido `POST /orders` — público e
   * sem limite de taxa — aceitava `shipping: 0` de qualquer um.
   */
  private async resolveShipping(
    dto: CreateOrderDto,
    subtotal: number,
    items: { quantity: number; unitPrice: number; productId: string }[]
  ): Promise<number> {
    const informed = Math.max(0, dto.shipping ?? 0);

    /**
     * Retirada não tem frete, e precisa sair antes da cotação.
     *
     * Sem esta linha o pedido de retirada seria cobrado: o valor informado é
     * zero, zero não bate com nenhuma opção da transportadora, e a regra
     * abaixo aplicaria "a mais barata da cotação" — exatamente a proteção
     * contra frete forjado, disparando contra a cliente que escolheu buscar a
     * peça em mãos.
     */
    if (dto.pickup) return 0;

    const settings = await this.settings.get().catch(() => null);
    if (settings && subtotal >= settings.freeShippingThreshold) return 0;
    const standardFee = round2(settings?.shippingFee ?? DEFAULT_STANDARD_SHIPPING);

    try {
      const products = await this.prisma.product.findMany({
        where: { id: { in: items.map((i) => i.productId) } },
        select: { id: true, category: true },
      });
      const categoryOf = new Map(products.map((p) => [p.id, p.category]));

      const quote = await this.shipping.quote({
        toZipCode: dto.zipCode,
        subtotal,
        items: items.map((item) => ({
          category: categoryOf.get(item.productId),
          quantity: item.quantity,
          unitPrice: item.unitPrice,
        })),
      });

      if (!quote.configured || quote.options.length === 0) {
        this.logger.warn(
          `Cotação de frete indisponível (informado: ${informed}); aplicando o frete padrão (${standardFee}).`
        );
        return standardFee;
      }

      // O serviço escolhido manda no preço. Bastava o valor bater com ALGUMA opção,
      // então dava para pedir o SEDEX e pagar o preço do PAC: a etiqueta é comprada
      // pelo serviço gravado no pedido, e a diferença saía do caixa da loja.
      const chosen = dto.shippingServiceId
        ? quote.options.find((option) => option.id === String(dto.shippingServiceId))
        : undefined;
      if (chosen) {
        if (Math.abs(chosen.price - informed) >= 0.01) {
          this.logger.warn(
            `Frete informado (${informed}) difere do serviço escolhido (${chosen.price}); vale o do serviço.`
          );
        }
        return round2(chosen.price);
      }

      const matches = quote.options.some((option) => Math.abs(option.price - informed) < 0.01);
      if (matches) return informed;

      const cheapest = Math.min(...quote.options.map((o) => o.price));
      this.logger.warn(
        `Frete informado (${informed}) não bate com nenhuma cotação; aplicando a mais barata (${cheapest}).`
      );
      return round2(cheapest);
    } catch {
      return standardFee;
    }
  }

  /**
   * Desconto do pedido, calculado aqui e não aceito do cliente.
   *
   * O progressivo (por quantidade de peças) e o cupom **não se somam**: vale o
   * maior dos dois. Somar os dois abriria a porta para 30% + cupom, o que come
   * a margem sem ninguém decidir por isso.
   */
  /**
   * Desconto do pedido e qual cupom, se algum, foi de fato o aplicado.
   *
   * Progressivo e cupom não somam: vale o maior dos dois. O `appliedCoupon` só
   * vem preenchido quando o cupom ganhou — antes o pedido gravava o código
   * digitado sempre que houvesse qualquer desconto, então um cupom expirado
   * aparecia como aplicado num pedido cujo desconto veio da faixa de peças, e
   * qualquer relatório de eficácia de cupom ficava inutilizável.
   *
   * O contador `usageCount` não sobe aqui: sobe no pagamento, em
   * `markPaidByAsaasPaymentId`. Já o LIMITE considera os pedidos que aguardam
   * pagamento (ver `CouponsService.usosGlobais`) - contar só o pago deixava o
   * limite estourar, e o trade-off inverso, alguém segurar usos sem pagar, dura
   * no máximo os 3 dias até o Pix vencer.
   */
  private async resolveDiscount(
    code: string | undefined,
    subtotal: number,
    items: { quantity: number }[],
    customerDocument?: string,
    /** O desconto que a tela mostrou. */
    descontoVisto?: number
  ): Promise<{ discount: number; appliedCoupon: string | null }> {
    const settings = await this.settings.get().catch(() => null);
    const tiers = parseTiers(settings?.progressiveDiscount);
    const totalItems = items.reduce((sum, i) => sum + i.quantity, 0);
    const percent = discountPercentFor(totalItems, tiers);
    const progressive = round2((subtotal * percent) / 100);

    let coupon = 0;
    let couponCode: string | null = null;
    let recusa: string | null = null;
    if (code?.trim()) {
      // O CPF vai junto: cupom de primeira compra é conferido aqui, no
      // servidor, e não só na tela. Sem isto bastava um POST direto para
      // aplicar o desconto de estreia em todo pedido.
      const result = await this.coupons.validate({
        code,
        orderTotal: subtotal,
        customerDocument,
      });
      if ('discountAmount' in result && result.valid) {
        coupon = round2(Math.min(subtotal, result.discountAmount));
        couponCode = result.code;
      } else {
        recusa = ('message' in result && result.message) || 'Cupom inválido.';
      }
    }

    const couponWins = Boolean(couponCode) && coupon > 0 && coupon >= progressive;
    const discount = Math.min(subtotal, Math.max(progressive, coupon));

    // Quem aplicou um cupom e viu um total não pode ser cobrada acima dele sem
    // aviso. Antes o cupom recusado aqui era descartado calado.
    if (code?.trim()) {
      const viuMais =
        descontoVisto === undefined
          ? recusa !== null && progressive === 0
          : descontoVisto > discount + 0.01;
      if (viuMais) {
        throw new BadRequestException(
          `${recusa ?? 'O desconto mudou.'} Remova o cupom, confira o total e tente de novo.`
        );
      }
    }

    return {
      discount,
      appliedCoupon: couponWins ? couponCode : null,
    };
  }

  async findOne(id: string) {
    const order = await this.prisma.order.findUnique({ where: { id }, include: { items: true } });
    if (!order) throw new NotFoundException('Pedido não encontrado');
    return order;
  }

  /** `remoteIp` é o IP de quem está comprando — o Asaas exige no cartão. */
  /**
   * A compra desta chave já virou pedido? Então é dele que se fala: criar outro
   * era cobrar a cliente duas vezes — bastava a conexão cair depois da cobrança
   * e ela tocar em "Confirmar pedido" de novo.
   */
  private async pedidoJaEnviado(checkoutKey: string) {
    const anterior = await this.prisma.order.findUnique({
      where: { checkoutKey },
      include: { items: true },
    });
    if (!anterior) return null;

    // Cartão recusado ou pedido cancelado: a nova tentativa é legítima.
    if (anterior.status === 'cancelado') {
      await this.prisma.order.updateMany({
        where: { id: anterior.id, status: 'cancelado' },
        data: { checkoutKey: null },
      });
      return null;
    }

    const resposta = {
      order: anterior,
      paymentUrl: null as string | null,
      paid: false,
      pix: null as { encodedImage: string; payload: string; expirationDate?: string } | null,
      paymentWarning: null as string | null,
    };

    if (anterior.status !== 'aguardando_pagamento') return { ...resposta, paid: true };

    // Ela saiu da página do banco e tocou em "Confirmar" de novo, talvez com outro
    // cartão: a espera antiga é encerrada e a compra recomeça.
    if (anterior.awaiting3ds) {
      if (await this.encerrarEsperaDoBanco(anterior)) return { ...resposta, paid: true };
      await this.prisma.order.updateMany({
        where: { id: anterior.id, status: 'cancelado' },
        data: { checkoutKey: null },
      });
      return null;
    }

    const semCobranca = !anterior.asaasPaymentId;
    if (semCobranca && Date.now() - anterior.createdAt.getTime() < PRAZO_DE_PROCESSAMENTO_MS) {
      throw new ConflictException(JA_PROCESSANDO);
    }

    // No cartão não se oferece link: pagar por ele podia ser pagar de novo.
    if (anterior.paymentMethod === 'cartao') {
      return {
        ...resposta,
        paymentWarning:
          'Já recebemos este pedido e o pagamento ainda está sendo confirmado. ' +
          'Não tente pagar de novo. Se preferir, chame a gente no WhatsApp.',
      };
    }

    if (!anterior.asaasPaymentId) {
      return {
        ...resposta,
        paymentWarning:
          'Seu pedido já foi registrado, mas o pagamento não foi gerado. ' +
          'Chame a gente no WhatsApp.',
      };
    }

    const pix =
      anterior.paymentMethod === 'pix'
        ? await this.asaas.getPixQrCode(anterior.asaasPaymentId).catch(() => null)
        : null;

    return { ...resposta, paymentUrl: anterior.asaasInvoiceUrl, pix };
  }

  /**
   * Encerra uma compra que esperava a confirmação do banco. `true` quando o banco
   * já tinha aprovado: aí ela está paga, e não se cobra outra.
   *
   * A cobrança é apagada no Asaas antes de o pedido fechar. Na dúvida, lança:
   * abrir outra com a primeira ainda viva deixaria a cliente pagar duas vezes.
   */
  private async encerrarEsperaDoBanco(order: {
    id: string;
    orderNumber: string;
    asaasPaymentId: string | null;
  }): Promise<boolean> {
    let situacao: string | null = null;
    if (order.asaasPaymentId) {
      try {
        situacao = (await this.asaas.getPayment(order.asaasPaymentId)).status;
      } catch (err) {
        // Cobrança que não existe mais não prende ninguém; Asaas mudo, sim.
        if (!(err instanceof AsaasRecusou && err.statusDoAsaas === 404)) situacao = 'SEM_RESPOSTA';
      }
    }
    if (order.asaasPaymentId && situacao && ASAAS_PAID_STATUSES.has(situacao)) {
      await this.markPaidByAsaasPaymentId(order.asaasPaymentId, order.id, { conferido: true });
      return true;
    }
    if (situacao === 'AWAITING_RISK_ANALYSIS') {
      throw new ConflictException(
        'Seu banco confirmou a compra anterior, e o pagamento está em análise. Não pague de novo: ' +
          'você recebe um e-mail assim que sair o resultado.'
      );
    }
    if (situacao === 'SEM_RESPOSTA' || !(await this.cancelarCobrancas(order, false))) {
      throw new ConflictException(
        'Seu banco ainda está respondendo sobre a compra anterior. Espere um minuto e tente de ' +
          'novo, ou chame a gente no WhatsApp.'
      );
    }
    await this.prisma.order.updateMany({
      where: { id: order.id, status: 'aguardando_pagamento' },
      data: { status: 'cancelado', awaiting3ds: false },
    });
    return false;
  }

  /**
   * Trocou de cartão para Pix com o banco ainda aberto: a primeira compra sai de
   * cena. Quem diz qual é ela é o navegador que a fez, pelo id do pedido: e-mail e
   * CPF sozinhos deixariam um estranho desfazer a compra de outra pessoa.
   */
  private async encerrarOutraEspera(dto: CreateOrderDto) {
    if (!dto.pedidoNoBanco) return;
    const aberta = await this.prisma.order.findFirst({
      where: {
        id: dto.pedidoNoBanco,
        awaiting3ds: true,
        status: 'aguardando_pagamento',
        customerEmail: { equals: dto.customerEmail, mode: 'insensitive' },
        customerDocument: onlyDigits(dto.customerDocument),
      },
      select: { id: true, orderNumber: true, asaasPaymentId: true },
    });
    if (aberta && (await this.encerrarEsperaDoBanco(aberta))) {
      throw new ConflictException(
        `Seu banco acabou de aprovar a compra anterior (pedido ${aberta.orderNumber}). ` +
          'Confira seu e-mail antes de comprar de novo.'
      );
    }
  }

  async create(dto: CreateOrderDto, remoteIp?: string) {
    // Antes de tudo, até do cupom: o de primeira compra recusaria o reenvio.
    const repetido = dto.checkoutKey ? await this.pedidoJaEnviado(dto.checkoutKey) : null;
    if (repetido) return repetido;

    // Sem o cartão, o Asaas abriria uma fatura onde qualquer cartão pode ser
    // tentado, fora dos limites e da confirmação do banco. A loja sempre o manda.
    if (dto.paymentMethod === 'cartao' && !dto.creditCard) {
      throw new BadRequestException('Preencha os dados do cartão.');
    }

    // Antes de gravar qualquer coisa: parcelamento acima do anunciado é recusado
    // aqui, sem deixar cliente atualizada nem pedido pela metade.
    const parcelas = resolverParcelas(
      dto.installmentCount,
      dto.paymentMethod,
      (await this.settings.get().catch(() => null))?.maxInstallments
    );
    const tresDS = this.prepararTresDS(dto, remoteIp);

    // Depois do reenvio e antes de gravar qualquer coisa: quem só repetiu a mesma
    // compra não gasta tentativa, e quem foi barrado não vira cliente nem pedido.
    const avaliacao = await this.protecao.avaliar({
      metodo: dto.paymentMethod,
      email: dto.customerEmail,
      documento: dto.customerDocument,
      ip: remoteIp,
      captchaToken: dto.captchaToken,
    });

    try {
      await this.encerrarOutraEspera(dto);
      const resultado = await this.registrarECobrar(dto, remoteIp, parcelas, tresDS.deviceInfo, [
        ...avaliacao.motivos,
        ...tresDS.motivos,
      ]);
      await this.protecao.registrarResultado(avaliacao, resultado.paid ? 'aprovada' : 'pendente');
      return resultado;
    } catch (err) {
      await this.protecao.registrarResultado(
        avaliacao,
        err instanceof CartaoRecusado ? 'recusada' : 'nao_cobrada'
      );
      throw err;
    }
  }

  /**
   * O que o Asaas precisa para pedir a confirmação do banco (3D Secure).
   *
   * Desligado até `ASAAS_3DS` existir, porque o Asaas só aceita depois de
   * habilitar na conta. Ligado, o cartão não segue sem os dados do aparelho:
   * aceitar a falta deles seria um jeito de pular a confirmação.
   */
  private prepararTresDS(
    dto: CreateOrderDto,
    remoteIp?: string
  ): { deviceInfo?: AsaasDeviceInfo; motivos: Motivo[] } {
    if (!tresDSLigado() || dto.paymentMethod !== 'cartao' || !dto.creditCard) {
      return { motivos: [] };
    }
    if (!dto.deviceInfo) {
      throw new BadRequestException({
        statusCode: 400,
        codigo: 'atualizar',
        message:
          'Não conseguimos preparar a confirmação do seu banco neste aparelho. Atualize a página ' +
          'e tente de novo, ou pague com Pix.',
      });
    }
    // O Asaas recusa IPv6 aqui, e a cliente não escolhe o endereço que a operadora
    // lhe dá: a compra segue sem a confirmação, e alguém olha antes de postar.
    const ip = (remoteIp ?? '').replace(/^::ffff:/i, '');
    if (!isIPv4(ip)) return { motivos: ['sem_3ds'] };
    return { deviceInfo: { ...dto.deviceInfo, remoteIp: ip }, motivos: [] };
  }

  private async registrarECobrar(
    dto: CreateOrderDto,
    remoteIp: string | undefined,
    parcelas: number,
    deviceInfo: AsaasDeviceInfo | undefined,
    motivosDeRevisao: Motivo[]
  ) {
    /**
     * Cadastro existente não é reescrito por quem não provou ser dono dele.
     *
     * `POST /orders` é público — a loja aceita compra sem cadastro. O `upsert`
     * usava o e-mail como se fosse credencial: bastava mandar o e-mail de uma
     * cliente conhecida para trocar o nome, o CPF e o endereço dela. Os pedidos
     * futuros iriam para o endereço do atacante, e o cupom de primeira compra
     * passaria a olhar um CPF que não é o dela.
     *
     * E-mail não prova nada: qualquer um sabe o meu.
     *
     * Os dados desta compra continuam sendo gravados — no próprio pedido, que é
     * onde eles têm que estar de qualquer forma. O endereço de entrega é o do
     * dia da compra, e não o do cadastro. O que não acontece mais é a compra de
     * um desconhecido reescrever a ficha de outra pessoa.
     *
     * Quem quiser atualizar o próprio cadastro faz em Meus Dados, autenticada.
     */
    const jaExiste = await this.prisma.customer.findUnique({
      where: { email: dto.customerEmail },
      select: {
        id: true,
        phone: true,
        documentNumber: true,
        zipCode: true,
        street: true,
        number: true,
        complement: true,
        neighborhood: true,
        city: true,
        state: true,
      },
    });

    /**
     * Preenche só o que está vazio.
     *
     * Cliente que comprou antes de o campo existir ganha o dado desta compra —
     * isso é ganho e não risco, porque não havia nada ali para sobrescrever. O
     * que estiver preenchido fica como está.
     */
    const soSeVazio = <T,>(atual: T | null | undefined, novo: T | undefined) =>
      atual ? undefined : novo || undefined;

    const customer = jaExiste
      ? await this.prisma.customer.update({
          where: { id: jaExiste.id },
          data: {
            phone: soSeVazio(jaExiste.phone, onlyDigits(dto.customerPhone)),
            documentNumber: soSeVazio(jaExiste.documentNumber, onlyDigits(dto.customerDocument)),
            zipCode: soSeVazio(jaExiste.zipCode, dto.zipCode),
            street: soSeVazio(jaExiste.street, dto.street),
            number: soSeVazio(jaExiste.number, dto.number),
            complement: soSeVazio(jaExiste.complement, dto.complement),
            neighborhood: soSeVazio(jaExiste.neighborhood, dto.neighborhood),
            city: soSeVazio(jaExiste.city, dto.city),
            state: soSeVazio(jaExiste.state, dto.state),
          },
        })
      : await this.prisma.customer.create({
          data: {
            name: dto.customerName,
            email: dto.customerEmail,
            phone: onlyDigits(dto.customerPhone),
            documentNumber: onlyDigits(dto.customerDocument),
            city: dto.city,
            neighborhood: dto.neighborhood,
            state: dto.state,
            zipCode: dto.zipCode,
            street: dto.street,
            number: dto.number,
            complement: dto.complement,
          },
        });

    const order = await this.prisma.$transaction(async (tx) => {
      // Preço vem do catálogo, nunca do corpo da requisição: `POST /orders` é
      // público, então aceitar `unitPrice`/`total` do cliente deixaria qualquer
      // pessoa comprar qualquer peça pelo valor que quisesse.
      const items = await this.priceItems(tx, dto.items);
      const subtotal = round2(items.reduce((sum, i) => sum + i.unitPrice * i.quantity, 0));
      const { discount, appliedCoupon } = await this.resolveDiscount(
        dto.couponCode,
        subtotal,
        items,
        dto.customerDocument,
        // Preço que baixou entre a tela e o servidor já favorece a cliente:
        // só o que passar dessa diferença conta como desconto perdido.
        dto.discount - Math.max(0, dto.subtotal - subtotal)
      );
      const shipping = await this.resolveShipping(dto, subtotal, items);
      const total = round2(Math.max(0, subtotal + shipping - discount));

      return tx.order.create({
        data: {
          orderNumber: generateOrderNumber(),
          reviewToken: generateReviewToken(),
          checkoutKey: dto.checkoutKey,
          customerId: customer.id,
          customerName: dto.customerName,
          customerEmail: dto.customerEmail,
          customerPhone: dto.customerPhone,
          customerDocument: onlyDigits(dto.customerDocument),
          zipCode: dto.zipCode,
          city: dto.city,
          // Sem bairro e UF não se emite etiqueta dos Correios. Ficam no
          // pedido, e não só no cadastro: o endereço de quem comprou é o do
          // dia da compra, e o cadastro muda quando a pessoa se muda.
          neighborhood: dto.neighborhood,
          state: dto.state,
          shippingServiceId: dto.shippingServiceId,
          shippingServiceName: dto.shippingServiceName,
          trackingConsent: dto.trackingConsent === true,
          utmSource: dto.utmSource,
          utmMedium: dto.utmMedium,
          utmCampaign: dto.utmCampaign,
          utmContent: dto.utmContent,
          utmTerm: dto.utmTerm,
          gclid: dto.gclid,
          referrer: dto.referrer,
          landingPage: dto.landingPage,
          street: dto.street,
          number: dto.number,
          complement: dto.complement,
          subtotal,
          shipping,
          discount,
          // Só o cupom que de fato venceu o progressivo. Gravar `dto.couponCode`
          // sempre que houvesse desconto registrava cupom expirado como aplicado.
          couponCode: appliedCoupon,
          total,
          paymentMethod: dto.paymentMethod,
          pickup: dto.pickup ?? false,
          metaFbp: dto.metaFbp,
          metaFbc: dto.metaFbc,
          // Só separa para revisão: a cobrança segue, o que espera é o envio.
          ...(motivosDeRevisao.length > 0
            ? { reviewStatus: 'pendente', reviewReasons: motivosDeRevisao }
            : {}),
          items: { create: items },
        },
        include: { items: true },
      });
    }, { timeout: 15000 }).catch((err) => {
      // Dois envios ao mesmo tempo: o índice único deixa só um passar.
      if (err?.code === 'P2002' && String(err.meta?.target).includes('checkoutKey')) {
        throw new ConflictException(JA_PROCESSANDO);
      }
      throw err;
    });

    await this.abandonedCart.markRecovered(dto.customerEmail);

    const payingWithCard = dto.paymentMethod === 'cartao' && Boolean(dto.creditCard);

    if (!this.asaas.isConfigured()) {
      await this.emailService.sendOrderAwaitingPayment(order);
      return {
        order,
        paymentUrl: null,
        paid: false,
        paymentWarning:
          'Pagamento online ainda não configurado. Entraremos em contato para combinar o pagamento.',
      };
    }

    /**
     * Existe cobrança no Asaas? A pergunta que decide se dá para cancelar.
     *
     * Não dá para responder pelo banco: se for justamente a gravação que
     * falhar, `asaasPaymentId` continua nulo e o cancelamento dispararia com o
     * cartão já cobrado. Esta variável guarda o fato — a chamada voltou com um
     * id —, que é o que realmente importa.
     */
    let cobrancaCriada: string | null = null;
    let tentouCobrar = false;

    try {
      const customer = await this.asaas.createCustomer({
        name: dto.customerName,
        cpfCnpj: onlyDigits(dto.customerDocument),
        email: dto.customerEmail,
        mobilePhone: onlyDigits(dto.customerPhone),
      });

      tentouCobrar = true;
      const payment = await this.asaas.createPayment({
        customer: customer.id,
        billingType: BILLING_TYPE[dto.paymentMethod],
        // Valor cobrado é o calculado pelo servidor, não o que o cliente mandou.
        value: order.total,
        dueDate: vencimentoDaCobranca(dto.paymentMethod),
        description: `Pedido ${order.orderNumber}`,
        externalReference: order.id,
        // Parcelamento: a loja anuncia 3x, então precisa pedir ao Asaas.
        // O número já passou pelo teto das Configurações em `resolverParcelas`.
        ...(parcelas > 1 ? { installmentCount: parcelas, totalValue: order.total } : {}),
        // Checkout transparente. Estes campos não são gravados em lugar nenhum.
        ...(payingWithCard
          ? {
              creditCard: dto.creditCard,
              creditCardHolderInfo: {
                name: dto.customerName,
                email: dto.customerEmail,
                cpfCnpj: onlyDigits(dto.customerDocument),
                postalCode: onlyDigits(dto.zipCode),
                addressNumber: dto.number,
                mobilePhone: onlyDigits(dto.customerPhone),
              },
              remoteIp,
            }
          : {}),
        ...(deviceInfo
          ? {
              deviceInfo,
              threeDSecure: { callbackUrl: this.voltaDoBanco(order) },
            }
          : {}),
      });
      const challengeUrl = payment.threeDSecureChallengeUrl || null;

      cobrancaCriada = payment.id;

      // A COBRANÇA EXISTE A PARTIR DAQUI. Gravar o vínculo é a primeira coisa
      // que se faz, sozinha, antes de estoque, cupom ou e-mail.
      //
      // Antes tudo isso vivia numa transação só: se a baixa de estoque
      // falhasse, ela levava junto o `asaasPaymentId`, e o pagamento ficava
      // órfão — cobrado no cartão do cliente, sem nenhum pedido apontando para
      // ele. Nem o webhook achava depois.
      const comCobranca = await this.prisma.order.update({
        where: { id: order.id },
        data: {
          asaasCustomerId: customer.id,
          asaasPaymentId: payment.id,
          asaasInvoiceUrl: payment.invoiceUrl,
          ...(challengeUrl ? { awaiting3ds: true } : {}),
        },
        include: { items: true },
      });

      const paidNow = ASAAS_PAID_STATUSES.has(payment.status);
      let updated = comCobranca;

      if (paidNow) {
        // Preenchido dentro da transação, avisado só depois do commit.
        let faltas: FaltaRegistrada[] = [];
        let virouPago = false;
        try {
          updated = await this.prisma.$transaction(async (tx) => {
            // O MESMO updateMany condicional do webhook, e não um update
            // direto.
            //
            // Gravar `asaasPaymentId` antes desta transação conserta o
            // pagamento órfão, mas abre uma porta: o pedido passa a ser
            // encontrável pelo webhook enquanto esta transação ainda roda. No
            // cartão o `PAYMENT_CONFIRMED` chega na hora, cai em outra
            // instância, e as duas baixavam estoque e contavam cupom — uma
            // venda, duas saídas, `usageCount` +2. Pior: com `zerar` a segunda
            // baixa nem dá erro, zera a variação e registra "VENDA ACIMA DO
            // ESTOQUE" para uma venda que não existiu.
            //
            // Quem encontrar o pedido fora de "pago" primeiro faz o trabalho;
            // o outro vê `count === 0` e sai sem efeito.
            const { count } = await tx.order.updateMany({
              where: { id: order.id, status: { not: 'pago' } },
              data: { status: 'pago', paidVia: 'asaas' },
            });

            if (count > 0) {
              virouPago = true;
              // Cartão aprovado na hora já sai do estoque: não faz sentido
              // esperar o webhook para um pagamento que a resposta já
              // confirmou. `zerar`: o dinheiro entrou, e recusar não o devolve.
              faltas = await this.syncStock(tx, comCobranca, 'pago', 'zerar');
              // O cupom era contado só no webhook, e o webhook desiste de um
              // pedido que já está pago — então compra no cartão aprovada na
              // hora nunca gastava uso nenhum do cupom.
              await this.syncCouponUsage(tx, comCobranca, 'pago');
            }

            return tx.order.findUniqueOrThrow({
              where: { id: order.id },
              include: { items: true },
            });
          });
        } catch (err) {
          // Pagamento aprovado e escrituração falhou. O pedido NÃO é
          // cancelado: o dinheiro está na conta. Fica em "aguardando" e o
          // webhook do Asaas, que chega em seguida, refaz a baixa.
          //
          // A baixa foi desfeita junto com a transação, então a falta que ela
          // tinha registrado também não existe mais. Quem avisa, se for o
          // caso, é o webhook quando refizer a baixa.
          faltas = [];
          virouPago = false;
          this.logger.error(
            `Pedido ${order.orderNumber}: pagamento aprovado, mas a baixa falhou. ` +
              `O webhook deve corrigir. Erro: ${err}`
          );
        }
        // `alertarEquipe` engole a falha do e-mail: não derruba a compra.
        await this.alertarFaltas(order.orderNumber, faltas);
        // Se o webhook chegou antes, o aviso já saiu por lá.
        if (virouPago) await this.avisarRevisao(updated);
      }

      // DAQUI PARA BAIXO NADA PODE DERRUBAR A COMPRA.
      //
      // E-mail e QR Code são acessórios de uma compra que já aconteceu: o
      // dinheiro está na conta e o pedido está gravado. Estavam dentro do
      // `try` de fora, e uma falha ali — `sendOrderConfirmed` consulta o banco
      // para achar o remetente, e banco serverless pisca — caía no `catch`, que
      // devolvia BadRequest. A loja então dizia "não foi possível finalizar o
      // pedido, tente novamente" com o cartão já cobrado, e o carrinho seguia
      // cheio: a cliente tentava de novo e era cobrada duas vezes.
      try {
        // "Pedido confirmado" só sai quando existe pagamento. Enquanto não há,
        // o e-mail é o de cobrança, com o caminho para pagar — dizer
        // "confirmado" sem um centavo pago fazia a cliente achar que tinha
        // terminado e a lojista achar que tinha vendido.
        if (paidNow) {
          await this.emailService.sendOrderConfirmed(updated, { paid: true });
          // Cartão aprovado na hora: o dinheiro já entrou, então a compra vale
          // para a Meta agora. O webhook chega em seguida e não conta de novo —
          // ele desiste de pedido que já está pago, e o `event_id` é o mesmo
          // número de pedido nos dois caminhos.
          await this.metaCapi.sendPurchase(updated);
        } else if (!challengeUrl) {
          // Esperando o banco não recebe este e-mail: ele leva um link para pagar,
          // e pagar por ele e confirmar no banco seria pagar duas vezes.
          await this.emailService.sendOrderAwaitingPayment(updated);
        }
      } catch (err) {
        this.logger.error(`Falha ao enviar o e-mail do pedido ${order.orderNumber}: ${err}`);
      }

      // Pix: traz o QR Code para a loja exibir na própria tela de confirmação,
      // em vez de mandar o cliente para a fatura do Asaas. Se falhar, o link
      // continua valendo — não é motivo para derrubar a compra.
      let pix: { encodedImage: string; payload: string; expirationDate?: string } | null = null;
      if (dto.paymentMethod === 'pix' && !paidNow) {
        try {
          pix = await this.asaas.getPixQrCode(payment.id);
        } catch {
          pix = null;
        }
      }

      return {
        order: updated,
        // Com o banco no meio, o link da fatura seria um jeito de pagar sem ele.
        paymentUrl: challengeUrl ? null : payment.invoiceUrl,
        paid: paidNow,
        pix,
        paymentWarning: null,
        challengeUrl,
      };
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Não foi possível processar o pagamento agora.';

      // Cartão recusado: o pedido não pode ficar pendurado como se fosse acontecer.
      // Cancela e devolve o motivo para o cliente tentar de novo.
      //
      // Cancelar SÓ se nenhuma cobrança chegou a existir. Cliente cobrado com
      // o pedido cancelado era o pior desfecho possível — dinheiro fora, peça
      // não reservada, e ninguém sabendo.
      //
      // A trava é `cobrancaCriada`, não o banco: se for a própria gravação do
      // vínculo que falhar, `asaasPaymentId` continua nulo e um `where` por ele
      // cancelaria o pedido cobrado. A variável guarda o fato.
      // Sem resposta do Asaas não é recusa: o cartão pode ter sido capturado.
      // Cancelar e pedir nova tentativa cobrava a cliente duas vezes.
      if (payingWithCard && tentouCobrar && !cobrancaCriada && !(err instanceof AsaasRecusou)) {
        return this.conferirCobrancaIncerta(order, err);
      }

      if (payingWithCard) {
        if (cobrancaCriada) {
          this.logger.error(
            `Pedido ${order.orderNumber} falhou DEPOIS de a cobrança ${cobrancaCriada} existir. ` +
              `NÃO cancelado de propósito — conferir no Asaas se houve captura. Erro: ${err}`
          );
        } else {
          await this.prisma.order.updateMany({
            where: { id: order.id, asaasPaymentId: null },
            data: { status: 'cancelado' },
          });
        }
        if (err instanceof AsaasRecusou) {
          if (tentouCobrar && err.cartaoRecusado) throw new CartaoRecusado(message);
          await this.avisarContaRecusada(err);
        }
        throw new BadRequestException(message);
      }

      // Pix/boleto: o pedido vale, só o link falhou. Avisa sem derrubar a
      // compra — e manda para Meus Pedidos, onde a segunda via é gerada na
      // hora em que a pessoa abrir.
      await this.emailService.sendOrderAwaitingPayment(order);
      return { order, paymentUrl: null, paid: false, paymentWarning: message };
    }
  }

  /** Para onde o banco devolve a cliente depois da confirmação. */
  private voltaDoBanco(order: { id: string; orderNumber: string; total: number }): string {
    const params = new URLSearchParams({
      pedido: order.orderNumber,
      id: order.id,
      total: order.total.toFixed(2),
      banco: '1',
    });
    return `${enderecoDaLoja()}/pedido-confirmado?${params}`;
  }

  /**
   * O Asaas recusou por causa da conta da loja, e não do cartão: chave vencida,
   * 3D Secure ligado aqui sem estar habilitado lá. Nenhum cartão passa enquanto
   * isso durar, e quem veria seria só a cliente.
   */
  private async avisarContaRecusada(err: AsaasRecusou) {
    const daConta = [401, 403].includes(err.statusDoAsaas ?? 0) || err.codigo === 'invalid_action';
    if (!daConta) return;
    this.logger.error(
      `Asaas recusou a cobrança pela conta da loja (${err.codigo}): ${err.message}`
    );
    await this.protecao.alertar('conta-asaas', 'O Asaas não está aceitando cartão da loja', [
      `O Asaas recusou uma cobrança por um motivo que não é o cartão: "${err.message}".`,
      'Enquanto isso durar, compras no cartão podem não passar. Confira a conta no Asaas e, se a ' +
        'confirmação do banco (3D Secure) acabou de ser ligada, se ela já está habilitada lá.',
    ]);
  }

  /** Pedido pago e separado para revisão: sem o aviso, ficaria parado sem ninguém saber. */
  private async avisarRevisao(order: {
    orderNumber: string;
    customerName: string;
    total: number;
    reviewStatus?: string | null;
    reviewReasons?: string[];
  }) {
    if (order.reviewStatus !== 'pendente') return;
    await this.alertarEquipe(`Conferir antes de postar: pedido ${order.orderNumber}`, [
      `O pedido ${order.orderNumber} (${order.customerName}, ${reais(order.total)}) foi pago e está ` +
        'separado para revisão. A etiqueta só sai depois que alguém liberar.',
      ...descreverMotivos(order.reviewReasons ?? []),
      'Se estiver tudo certo, toque em "Liberar pedido". Se não, use "Estornar e cancelar", que ' +
        'devolve pela própria cobrança.',
    ]);
  }

  /** A lojista conferiu e autoriza o envio. */
  async liberarRevisao(id: string) {
    const { count } = await this.prisma.order.updateMany({
      where: { id, reviewStatus: 'pendente' },
      data: { reviewStatus: 'aprovado', reviewedAt: new Date() },
    });
    const order = await this.findOne(id);
    if (count > 0) this.logger.log(`Pedido ${order.orderNumber}: revisão liberada no painel.`);
    return order;
  }

  /**
   * A criação da cobrança no cartão não respondeu. Pergunta ao Asaas o que
   * existe e, na dúvida, mantém o pedido e pede para NÃO pagar de novo.
   */
  private async conferirCobrancaIncerta<
    T extends { id: string; orderNumber: string; customerName: string; total: number },
  >(order: T, erro: unknown) {
    this.logger.error(`Pedido ${order.orderNumber}: cartão sem resposta do Asaas: ${erro}`);

    const cobrancas = await this.asaas
      .listPaymentsByExternalReference(order.id)
      .then((r) => (r.data ?? []).filter((p) => !p.deleted))
      .catch(() => []);
    const paga = cobrancas.find((p) => ASAAS_PAID_STATUSES.has(p.status));

    if (paga) {
      const confirmado = await this.markPaidByAsaasPaymentId(paga.id, order.id, {
        conferido: true,
      });
      return {
        order: confirmado ?? order,
        paymentUrl: paga.invoiceUrl,
        paid: true,
        pix: null,
        paymentWarning: null,
      };
    }

    const emAnalise = cobrancas.find((p) => REUSABLE_ASAAS_STATUSES.has(p.status));
    if (emAnalise) {
      await this.prisma.order.updateMany({
        where: { id: order.id, asaasPaymentId: null },
        data: { asaasPaymentId: emAnalise.id, asaasInvoiceUrl: emAnalise.invoiceUrl },
      });
    }

    await this.alertarEquipe(`Cartão sem confirmação: ${order.orderNumber}`, [
      `O Asaas não respondeu à cobrança do pedido ${order.orderNumber} ` +
        `(${order.customerName}, ${reais(order.total)}).`,
      'Confira no painel do Asaas se o cartão foi cobrado antes de falar com a cliente.',
    ]);

    return {
      order,
      paymentUrl: null,
      paid: false,
      pix: null,
      paymentWarning:
        'Não conseguimos confirmar o pagamento do cartão. Não tente pagar de novo: ' +
        'vamos conferir e falar com você. Se preferir, chame a gente no WhatsApp.',
    };
  }

  /**
   * Apaga no Asaas as cobranças em aberto de um pedido que deixou de existir.
   *
   * Sem isto o boleto e o Pix continuavam pagáveis, e o dinheiro entrava para
   * um pedido cancelado ou apagado. Nunca derruba quem chamou: se o Asaas
   * falhar, a equipe é avisada para apagar à mão.
   *
   * Devolve `true` quando não sobrou cobrança em aberto. `avisar: false` é de quem
   * ainda não fechou o pedido e vai lidar com a falha.
   */
  private async cancelarCobrancas(
    order: { id: string; orderNumber: string; asaasPaymentId: string | null },
    avisar = true
  ): Promise<boolean> {
    try {
      if (!this.asaas.isConfigured()) return false;

      const cobrancas = await this.asaas
        .listPaymentsByExternalReference(order.id)
        .then((r) => r.data ?? []);

      const parcelamentos = new Set<string>();
      for (const cobranca of cobrancas) {
        if (cobranca.deleted || !CANCELAVEIS_NO_ASAAS.has(cobranca.status)) continue;
        if (!cobranca.installment) {
          await this.asaas.deletePayment(cobranca.id);
        } else if (!parcelamentos.has(cobranca.installment)) {
          parcelamentos.add(cobranca.installment);
          await this.asaas.deleteInstallment(cobranca.installment);
        }
      }
      return !cobrancas.some((p) => ASAAS_PAID_STATUSES.has(p.status));
    } catch (err) {
      this.logger.error(`Pedido ${order.orderNumber}: cobrança não apagada no Asaas: ${err}`);
      if (!avisar) return false;
      await this.alertarEquipe(`Cobrança ainda ativa: ${order.orderNumber}`, [
        `O pedido ${order.orderNumber} foi cancelado ou apagado, mas a cobrança no Asaas ` +
          'não pôde ser removida.',
        'Apague a cobrança no painel do Asaas para a cliente não pagar um pedido que não existe.',
      ]);
      return false;
    }
  }

  /**
   * Devolve o dinheiro e cancela o pedido, nessa ordem.
   *
   * A ordem e o ponto. Cancelar primeiro e estornar depois deixa a janela em
   * que o pedido consta cancelado, a peca voltou ao estoque, e o dinheiro
   * continua na conta da loja - e ninguem vai atras, porque a tela ja diz
   * cancelado. Estornando primeiro, uma falha para o processo inteiro e o
   * pedido segue pago, que e verdade.
   *
   * Nao aceita pedido ja cancelado nem pedido sem cobranca no Asaas. Pagamento
   * combinado por fora (Pix na mao, dinheiro) nao tem o que estornar aqui: o
   * caminho e cancelar e devolver por onde recebeu.
   */
  /**
   * Só responde se o pedido já foi pago.
   *
   * A tela de confirmação pergunta isso de tempos em tempos enquanto a cliente
   * paga o Pix em outro aplicativo. Uma coluna, um booleano — nada mais sai
   * daqui, porque o endereço é público.
   */
  async isPaid(id: string): Promise<{ pago: boolean; cancelado: boolean }> {
    const order = await this.prisma.order.findUnique({
      where: { id },
      select: { status: true },
    });
    return {
      pago: order ? DEBITED_STATUSES.has(order.status) : false,
      cancelado: order?.status === 'cancelado',
    };
  }

  async refund(id: string) {
    const order = await this.findOne(id);

    if (order.status === 'cancelado') {
      throw new BadRequestException('Este pedido já está cancelado.');
    }
    if (!order.asaasPaymentId) {
      throw new BadRequestException(
        'Este pedido não tem cobrança no Asaas. Cancele e devolva o valor pelo mesmo caminho em que recebeu.'
      );
    }

    // Parcelado no cartão é um parcelamento com uma cobrança por parcela, e o
    // Asaas recusa estornar uma delas sozinha. Descobrir isso antes evita a
    // mensagem "Não é possível estornar individualmente esta cobrança", que não
    // diz o que fazer a seguir.
    const cobranca = await this.asaas.getPayment(order.asaasPaymentId);

    if (cobranca.installment) {
      await this.asaas.refundInstallment(cobranca.installment);
    } else {
      await this.asaas.refundPayment(
        order.asaasPaymentId,
        `Estorno do pedido ${order.orderNumber} — NO EXCUSE`
      );
    }

    // Só depois do dinheiro devolvido: a peça volta ao estoque e o uso do
    // cupom é liberado, pelos mesmos helpers do webhook.
    //
    // O `updateMany` condicional vem ANTES do estoque, pelo mesmo motivo que em
    // `updateStatus`: `order` foi lido fora da transação e entre a leitura e a
    // gravação cabe outro caminho fechando o pedido — a segunda aba da lojista,
    // ou o `PAYMENT_REFUNDED` do Asaas chegando pelo webhook. Os dois leem
    // "pago", os dois concluem que precisam devolver a peça, e o estoque é
    // creditado DUAS vezes: a loja passa a anunciar uma peça que não tem.
    // Quem perde a corrida não credita nada e não manda e-mail.
    const { cancelado, venceu } = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.order.updateMany({
        where: { id, status: order.status },
        data: { status: 'cancelado' },
      });

      if (count === 0) {
        this.logger.warn(
          `Pedido ${order.orderNumber}: o status mudou entre a leitura e o estorno. ` +
            'Estoque e cupom não foram mexidos de novo.'
        );
        return {
          cancelado: await tx.order.findUniqueOrThrow({ where: { id }, include: { items: true } }),
          venceu: false,
        };
      }

      await this.syncStock(tx, order, 'cancelado');
      await this.syncCouponUsage(tx, order, 'cancelado');
      return {
        cancelado: await tx.order.findUniqueOrThrow({ where: { id }, include: { items: true } }),
        venceu: true,
      };
    });

    // O e-mail sai depois do estorno confirmado e do pedido fechado. Falhar
    // aqui nao pode desfazer um dinheiro que ja voltou.
    if (venceu) {
      try {
        await this.emailService.sendOrderRefunded(cancelado);
      } catch (erro) {
        this.logger.error(
          `Estorno do pedido ${order.orderNumber} feito, mas o aviso por e-mail falhou: ${erro}`
        );
      }
      this.logger.log(`Pedido ${order.orderNumber} estornado no Asaas e cancelado.`);
    }

    return cancelado;
  }

  async updateStatus(id: string, dto: UpdateOrderStatusDto) {
    const current = await this.findOne(id);
    // Só quem realmente moveu o pedido para "pago" avisa a cliente. Comparar
    // com `current.status` não bastava: marcar pago, marcar enviado por engano
    // e voltar para pago mandava o segundo "pagamento aprovado", porque o
    // status anterior era "enviado" e não "pago".
    const virouPago = dto.status === 'pago' && !DEBITED_STATUSES.has(current.status);

    // Antes de a peça sair: nada em revisão, e o dinheiro ainda no Asaas.
    if (dto.status === 'enviado' && current.status !== 'enviado') {
      await this.liberacao.exigir(current);
    }

    let venceu = false;
    let updated = await this.prisma.$transaction(async (tx) => {
      /**
       * Quem move o pedido é quem viu o status anterior.
       *
       * `current` é lido fora da transação, e entre a leitura e a gravação cabe
       * o webhook do Asaas. O cenário real: a lojista vê o dinheiro cair no app
       * e clica "Marcar como pago" no mesmo instante em que o
       * `PAYMENT_RECEIVED` chega. Os dois leem "aguardando pagamento". O
       * webhook vence e debita o estoque; esta transação, com o status velho na
       * mão, conclui que ainda precisa debitar — e **tira a peça do estoque
       * duas vezes**, conta o cupom duas vezes e manda dois "pagamento
       * aprovado".
       *
       * O `updateMany` condicional resolve porque a condição é avaliada no
       * banco, no momento da escrita: se o status já mudou, `count` é zero e
       * nada mais acontece. É o mesmo padrão que o webhook já usava — este
       * caminho é que tinha ficado de fora.
       */
      const { count } = await tx.order.updateMany({
        where: { id, status: current.status },
        data: {
          status: dto.status,
          // Mudou à mão: ninguém mais espera o banco por este pedido.
          awaiting3ds: false,
          ...(dto.status === 'enviado'
            ? { shippedAt: new Date(), trackingCode: dto.trackingCode }
            : {}),
          ...(virouPago ? { paidVia: 'manual' } : {}),
        },
      });

      if (count === 0) {
        // Outro caminho chegou primeiro e já fez o que tinha que fazer.
        this.logger.warn(
          `Pedido ${current.orderNumber}: status mudou entre a leitura e a gravação. ` +
            'Alteração ignorada para não debitar estoque duas vezes.'
        );
        return tx.order.findUniqueOrThrow({ where: { id }, include: { items: true } });
      }

      // Só depois de ter vencido a corrida: tirar do estoque e contar o cupom,
      // pelos mesmos helpers do webhook para não divergirem.
      await this.syncStock(tx, current, dto.status);
      await this.syncCouponUsage(tx, current, dto.status);
      venceu = true;

      return tx.order.findUniqueOrThrow({ where: { id }, include: { items: true } });
    });

    // Só pedido que ainda não foi pago: cancelar um pago "sem estornar" não
    // mexe no dinheiro. O vínculo sai junto, para que reabrir o pedido gere
    // uma cobrança nova em vez de apontar para a apagada.
    if (venceu && dto.status === 'cancelado' && current.status === 'aguardando_pagamento') {
      if (await this.cancelarCobrancas(current)) {
        await this.prisma.order.updateMany({
          where: { id, status: 'cancelado' },
          data: { asaasPaymentId: null, asaasInvoiceUrl: null },
        });
        updated = { ...updated, asaasPaymentId: null, asaasInvoiceUrl: null };
      }
    }

    if (dto.status === 'enviado') {
      await this.emailService.sendOrderShipped(updated);
    }

    // Pagamento fora do Asaas — Pix direto, transferência, combinado no
    // WhatsApp — só existe aqui. Desde que "Pedido confirmado" passou a
    // depender do dinheiro entrar, o webhook virou o único lugar que confirma,
    // e quem pagava por fora ficava com a última mensagem da loja dizendo
    // "falta o pagamento". A cliente pagou e tudo que ela tem diz que não.
    if (virouPago) {
      await this.emailService.sendPaymentApproved(updated);
      await this.metaCapi.sendPurchase(updated);
    }

    return updated;
  }

  /**
   * Garante que um pedido em aberto tenha cobrança no Asaas, criando uma se
   * faltar.
   *
   * Um pedido chega aqui sem cobrança por dois caminhos, os dois de propósito:
   * a loja rodou sem `ASAAS_API_KEY`, ou a chamada ao Asaas falhou no checkout
   * e o pedido foi mantido — no Pix e no boleto a compra vale, só o link
   * falhou. O que faltava era a volta: o cliente abria "Pagar este pedido" e
   * não havia nada para mostrar.
   *
   * A segunda via sai como UNDEFINED: os dados do cartão não são guardados em
   * lugar nenhum, então não dá para repetir a forma original — e a fatura do
   * Asaas com tipo indefinido é justamente a tela onde a pessoa escolhe entre
   * Pix, boleto e cartão.
   *
   * Falha do Asaas não é erro para quem pediu: devolve o pedido como está e
   * quem chamou mostra o caminho do WhatsApp.
   */
  /**
   * Token do link de avaliação, criando um se o pedido ainda não tiver.
   *
   * O token passou a ser gerado no checkout, mas nenhum pedido anterior a isso
   * ganhou o seu — e no painel o botão "Copiar link de avaliação" só existia
   * quando o campo estava preenchido. Resultado: justamente as primeiras
   * clientes, as que já receberam a peça e teriam o que dizer, eram as que a
   * lojista não conseguia convidar.
   *
   * Criar sob demanda também evita ter que mexer no banco de produção para
   * corrigir pedidos antigos.
   */
  async ensureReviewToken(orderId: string): Promise<{ reviewToken: string }> {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      select: { id: true, reviewToken: true },
    });
    if (!order) throw new NotFoundException('Pedido não encontrado');
    if (order.reviewToken) return { reviewToken: order.reviewToken };

    // Condicional, não `update` direto: dois cliques seguidos gravariam tokens
    // diferentes, e o segundo mataria o link que o primeiro já colou numa
    // conversa de WhatsApp. Quem perde a corrida lê o token do vencedor.
    await this.prisma.order.updateMany({
      where: { id: order.id, reviewToken: null },
      data: { reviewToken: generateReviewToken() },
    });

    const atual = await this.prisma.order.findUniqueOrThrow({
      where: { id: order.id },
      select: { reviewToken: true },
    });
    return { reviewToken: atual.reviewToken as string };
  }

  async ensureOpenPayment(orderId: string) {
    const order = await this.prisma.order.findUnique({ where: { id: orderId } });
    if (!order) throw new NotFoundException('Pedido não encontrado');

    const semCobranca = !order.asaasPaymentId;
    if (order.status !== 'aguardando_pagamento' || !semCobranca) return order;
    if (!this.asaas.isConfigured()) {
      this.logger.warn(
        `Pedido ${order.orderNumber} está sem cobrança e o Asaas não está configurado.`
      );
      return order;
    }

    try {
      // Primeiro pergunta ao Asaas se já existe cobrança para este pedido.
      //
      // "Sem cobrança" era decidido só pelo nosso banco. Mas o caminho que
      // deixa `asaasPaymentId` nulo é justamente aquele em que a criação deu
      // certo do lado do Asaas e a resposta se perdeu — então criar outra
      // deixava DUAS cobranças vivas para o mesmo pedido. E o Asaas avisa a
      // cliente sobre as duas: ela paga uma, a outra segue de pé, e a que ela
      // pagou pode ser a que o nosso banco não conhece.
      const existentes = await this.asaas
        .listPaymentsByExternalReference(order.id)
        .then((r) => (r.data ?? []).filter((p) => !p.deleted))
        .catch((err) => {
          // Sem resposta do Asaas seguimos criando, como antes. Fica no log
          // porque é aqui que uma cobrança duplicada pode nascer.
          this.logger.warn(
            `Não deu para consultar cobranças do pedido ${order.orderNumber}: ${err}`
          );
          return [];
        });

      // Cobrança já paga: a criação tinha dado certo, a resposta se perdeu, e a
      // cliente pagou. Vincula e confirma — mandá-la para uma fatura seria
      // pedir o mesmo dinheiro duas vezes.
      const jaPaga = existentes.find((p) => ASAAS_PAID_STATUSES.has(p.status));
      if (jaPaga) {
        this.logger.warn(
          `Pedido ${order.orderNumber} já estava PAGO no Asaas (cobrança ${jaPaga.id}) ` +
            'sem vínculo no banco. Confirmando agora.'
        );
        await this.prisma.order.updateMany({
          where: { id: order.id, asaasPaymentId: null },
          data: { asaasPaymentId: jaPaga.id, asaasInvoiceUrl: jaPaga.invoiceUrl },
        });
        await this.markPaidByAsaasPaymentId(jaPaga.id, order.id, {
          conferido: true,
        });
        return this.prisma.order.findUniqueOrThrow({ where: { id: order.id } });
      }

      const aproveitavel = existentes.find((p) => REUSABLE_ASAAS_STATUSES.has(p.status));

      if (aproveitavel) {
        this.logger.warn(
          `Pedido ${order.orderNumber} já tinha cobrança ${aproveitavel.id} no Asaas ` +
            'sem vínculo no banco. Adotada em vez de criar outra.'
        );
        await this.prisma.order.updateMany({
          where: { id: order.id, asaasPaymentId: null },
          data: { asaasPaymentId: aproveitavel.id, asaasInvoiceUrl: aproveitavel.invoiceUrl },
        });
        return this.prisma.order.findUniqueOrThrow({ where: { id: order.id } });
      }

      const asaasCustomerId =
        order.asaasCustomerId ??
        (
          await this.asaas.createCustomer({
            name: order.customerName,
            cpfCnpj: onlyDigits(order.customerDocument),
            email: order.customerEmail,
            mobilePhone: onlyDigits(order.customerPhone),
          })
        ).id;

      const payment = await this.asaas.createPayment({
        customer: asaasCustomerId,
        billingType: 'UNDEFINED',
        value: order.total,
        dueDate: vencimentoDaCobranca('indefinido'),
        description: `Pedido ${order.orderNumber}`,
        externalReference: order.id,
      });

      // Grava só se o pedido continuar sem cobrança.
      //
      // Dois cliques em "Pagar este pedido", ou duas abas, chegam juntos aqui:
      // os dois leem `asaasPaymentId` nulo e os dois criam cobrança. Com um
      // update simples, a segunda sobrescrevia a primeira — e se a cliente
      // tivesse pago a que perdeu, o webhook chegaria com um id que o pedido
      // nao tem mais e o pagamento sumiria. A condição no `where` faz a
      // segunda achar zero linhas e desistir.
      const { count } = await this.prisma.order.updateMany({
        where: { id: order.id, asaasPaymentId: null },
        data: {
          asaasCustomerId,
          asaasPaymentId: payment.id,
          asaasInvoiceUrl: payment.invoiceUrl,
        },
      });

      if (count === 0) {
        // A cobrança recém-criada fica órfã e vence sozinha. É inofensiva: o
        // link dela nunca chegou a sair daqui.
        this.logger.warn(
          `Cobrança concorrente no pedido ${order.orderNumber}. Mantida a que gravou primeiro.`
        );
      } else {
        this.logger.log(`Segunda via de cobrança criada para o pedido ${order.orderNumber}.`);
      }

      return this.prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    } catch (err) {
      this.logger.error(
        `Não foi possível criar a segunda via do pedido ${order.orderNumber}: ${err}`
      );
      return order;
    }
  }

  /**
   * Confirma o pagamento: baixa o estoque, conta o uso do cupom e avisa o
   * cliente.
   *
   * A trava de idempotência é o `updateMany` condicional, não o `if` acima
   * dele. O Asaas dispara `PAYMENT_CONFIRMED` e `PAYMENT_RECEIVED` — no Pix
   * quase juntos —, e em serverless os dois POSTs caem em instâncias
   * diferentes: as duas liam "aguardando_pagamento" e as duas baixavam
   * estoque. Com o update condicional, só a primeira encontra o pedido no
   * status anterior; a segunda vê `count === 0` e desiste sem efeito nenhum.
   *
   * A trava é por `DEBITED_STATUSES`, e não pelo status `pago` sozinho. No Pix
   * os dois eventos chegam juntos e `pago` bastava; no cartão o
   * `PAYMENT_RECEIVED` marca a liquidação do dinheiro, que cai ~30 dias depois
   * (uma vez por parcela, no parcelado) — com a peça já enviada e entregue.
   * Nesse ponto o pedido está em `enviado`, o `not: 'pago'` casava, e o evento
   * antigo puxava o pedido de volta para `pago`, mandava "pagamento aprovado —
   * entrou em preparação" para quem já tinha a peça em casa e repetia o
   * Purchase na Meta fora da janela de deduplicação dela.
   */
  async markPaidByAsaasPaymentId(
    asaasPaymentId: string,
    externalReference?: string,
    /** `conferido`: quem chamou acabou de ler a cobrança paga no próprio Asaas. */
    opcoes: { conferido?: boolean } = {}
  ) {
    // `externalReference` é o id do pedido, que a loja manda ao criar a
    // cobrança. Serve de rede: se a resposta do Asaas se perdeu e o
    // `asaasPaymentId` nunca chegou a ser gravado, o pagamento seria de um
    // pedido que a busca não encontra — dinheiro recebido, pedido eternamente
    // "aguardando". Pelo externalReference ele volta a encontrar o dono, e o
    // id é gravado de uma vez.
    let order = await this.prisma.order.findFirst({
      where: { asaasPaymentId },
      include: { items: true },
    });
    let pagouMenos = false;
    // A cobrança que foi paga, quando não é a que o pedido guardava.
    let outraCobranca = false;

    if (order && order.status === 'aguardando_pagamento' && !opcoes.conferido) {
      const { resposta } = await this.conferirNoAsaas(asaasPaymentId, order);
      if (resposta === 'negado') return order;
      pagouMenos = resposta === 'valor_menor';
    }

    if (!order && externalReference) {
      // Sem `asaasPaymentId: null` no filtro, de propósito. O pedido pode já
      // ter OUTRA cobrança gravada e a cliente ter pago esta — acontece quando
      // a primeira criação se perdeu no caminho e o Asaas avisou a cliente
      // sobre as duas. Exigir vínculo nulo aqui deixava justamente esse
      // pagamento sem dono.
      order = await this.prisma.order.findFirst({
        where: { id: externalReference },
        include: { items: true },
      });
      if (order) {
        // Antes de gravar o vínculo: a referência veio no corpo do aviso, e só o
        // Asaas pode dizer que esta cobrança é mesmo deste pedido.
        // Pedido já resolvido não muda por este aviso (a segunda parcela, um mês
        // depois, cai aqui), então não há o que perguntar.
        if (!opcoes.conferido && order.status === 'aguardando_pagamento') {
          const { resposta, parcelado } = await this.conferirNoAsaas(asaasPaymentId, order, true);
          if (resposta === 'negado') return order;
          pagouMenos = resposta === 'valor_menor';
          // Parcela do mesmo parcelamento: o vínculo com a primeira continua valendo.
          outraCobranca = Boolean(order.asaasPaymentId) && resposta !== 'indisponivel' && !parcelado;
        }
        this.logger.warn(
          `Pagamento ${asaasPaymentId} chegou sem vínculo; casado com o pedido ` +
            `${order.orderNumber} pelo externalReference` +
            (order.asaasPaymentId
              ? ` (que já tinha a cobrança ${order.asaasPaymentId} — conferir cobrança em duplicidade).`
              : '.')
        );
        await this.prisma.order.updateMany({
          where: { id: order.id, asaasPaymentId: null },
          data: { asaasPaymentId },
        });
      }
    }

    // Evento de pagamento que não casa com pedido nenhum é dinheiro entrando
    // sem destino. Antes saía calado, indistinguível de um evento repetido.
    if (!order) {
      this.logger.error(
        `Pagamento ${asaasPaymentId} confirmado no Asaas e não achou pedido nenhum` +
          `${externalReference ? ` (externalReference: ${externalReference})` : ' (sem externalReference)'}.`
      );
      await this.alertarEquipe('Pagamento sem pedido', [
        `O Asaas confirmou o pagamento ${asaasPaymentId}` +
          `${externalReference ? ` (referência ${externalReference})` : ''}, e nenhum pedido da loja ` +
          'corresponde a ele.',
        'O dinheiro entrou. Procure a cobrança no painel do Asaas para saber quem pagou e o quê, ' +
          'e combine com a cliente: refazer o pedido ou devolver o valor.',
      ]);
      return null;
    }

    if (DEBITED_STATUSES.has(order.status)) return order;

    /**
     * Pagamento que chega para pedido CANCELADO não promove nada.
     *
     * O guard antigo era "qualquer status que ainda não debitou", e `cancelado`
     * passava por ele: uma parcela que caiu depois do cancelamento, ou um
     * boleto pago após o vencimento, ressuscitava o pedido para "pago" — já
     * estornado, ou com a peça já revendida para outra cliente. O pedido voltava
     * à fila de envio como se nada tivesse acontecido.
     *
     * Mas calar também não serve: o dinheiro ENTROU na conta do Asaas. Alguém
     * precisa devolver ou combinar com a cliente, e isso é decisão humana — o
     * código não tem como saber se a peça ainda existe. Por isso grita no log em
     * vez de tratar como evento repetido.
     */
    if (order.status === 'cancelado') {
      this.logger.error(
        `DINHEIRO EM PEDIDO CANCELADO: o pagamento ${asaasPaymentId} foi confirmado no Asaas ` +
          `para o pedido ${order.orderNumber}, que está CANCELADO. O pedido NÃO foi reaberto e ` +
          'o estoque não foi mexido. Confira no painel do Asaas se o valor precisa ser estornado ' +
          'ou se a venda vai ser refeita.'
      );
      await this.alertarEquipe(`Pagamento em pedido cancelado: ${order.orderNumber}`, [
        `O Asaas confirmou o pagamento ${asaasPaymentId} do pedido ${order.orderNumber} ` +
          `(${order.customerName}, ${reais(order.total)}), que está CANCELADO.`,
        'O pedido não foi reaberto e o estoque não foi mexido. Confira se a peça ainda existe: ' +
          'se sim, refaça a venda; se não, devolva o valor pelo painel do Asaas.',
      ]);
      return order;
    }

    // Preenchido dentro da transação, avisado só depois do commit.
    let faltas: FaltaRegistrada[] = [];
    const updated = await this.prisma.$transaction(async (tx) => {
      // Lista branca, não lista negra: só `aguardando_pagamento` vira `pago`.
      // Com `notIn`, todo status novo que alguém inventasse no futuro entrava
      // aqui de graça — era assim que `cancelado` passava.
      const { count } = await tx.order.updateMany({
        where: { id: order.id, status: 'aguardando_pagamento' },
        data: {
          status: 'pago',
          paidVia: 'asaas',
          awaiting3ds: false,
          // Estorno e conferência antes do envio olham esta cobrança, e não a que
          // ficou em aberto.
          ...(outraCobranca ? { asaasPaymentId } : {}),
          // O dinheiro entrou, então o pedido é pago. Faltar parte dele é
          // conversa com a cliente, e ela acontece antes de postar.
          ...(pagouMenos
            ? {
                reviewStatus: 'pendente',
                reviewReasons: { push: 'valor_diferente' },
              }
            : {}),
        },
      });
      // Outro evento do mesmo pagamento chegou primeiro e já fez tudo.
      if (count === 0) return null;

      // É aqui que a peça sai do estoque e o cupom conta de verdade.
      //
      // `zerar`, e não `recusar`: o dinheiro já está na conta. Recusar aqui
      // desfazia a transação inteira, o webhook respondia erro, o Asaas
      // reenviava, e o mesmo erro se repetia — o pedido ficava preso em
      // "aguardando pagamento" para sempre, pago e invisível. Vender acima do
      // estoque é problema para a lojista resolver com a cliente; perder o
      // registro do pagamento não tem conserto.
      faltas = await this.syncStock(tx, order, 'pago', 'zerar');
      await this.syncCouponUsage(tx, order, 'pago');

      return tx.order.findUnique({ where: { id: order.id }, include: { items: true } });
    });

    if (!updated) return order;

    // DAQUI PARA BAIXO NADA PODE DERRUBAR O WEBHOOK.
    //
    // O pedido já está pago e a peça já saiu do estoque - está commitado. E-mail
    // e Purchase são acessórios, e o `create` já os isola pelo mesmo motivo
    // ("banco serverless pisca": `sendPaymentApproved` consulta o banco para
    // achar o remetente). Aqui eles estavam soltos: uma falha subia como 500, o
    // Asaas interrompe a fila de webhooks depois de falhas seguidas, e a partir
    // dali NENHUM outro Pix era confirmado ate alguem reativar no painel. No
    // reenvio o pedido ja esta pago e a trava acima desiste: e-mail e Purchase
    // nunca saiam.
    //
    // Cada um no seu try: falhar o e-mail nao pode cancelar o Purchase.
    //
    // O aviso de venda acima do estoque já se isola sozinho (`alertarEquipe`
    // nunca lança), e vem primeiro: é o que pede ação da equipe.
    await this.alertarFaltas(order.orderNumber, faltas);
    await this.avisarRevisao(updated);
    try {
      await this.emailService.sendPaymentApproved(updated);
    } catch (err) {
      this.logger.error(
        `Pedido ${updated.orderNumber}: pago, mas o e-mail de pagamento aprovado falhou: ${err}`
      );
    }
    // A compra só vira Purchase quando o dinheiro entra. Pix que ninguém paga
    // não é venda, e contá-lo ensinaria a Meta a procurar mais gente parecida
    // com quem abandona o pagamento.
    try {
      await this.metaCapi.sendPurchase(updated);
    } catch (err) {
      this.logger.error(`Pedido ${updated.orderNumber}: pago, mas o Purchase da Meta falhou: ${err}`);
    }
    return updated;
  }

  /**
   * O aviso diz "pago". O Asaas confirma?
   *
   * O webhook é protegido por um token, e um token vaza: quem o tivesse marcaria
   * qualquer pedido como pago. Aqui a resposta vem da API do Asaas, com a chave
   * da loja, e não do corpo que alguém mandou.
   *
   * `indisponivel` deixa passar, com o token valendo como antes. Recusar faria o
   * Asaas reenviar e, depois de falhas seguidas, parar a fila inteira — nenhum
   * Pix seria confirmado. A conferência se repete antes de a peça sair
   * (`LiberacaoDoPedido`), e lá sem resposta não há envio.
   */
  private async conferirNoAsaas(
    paymentId: string,
    order: { id: string; orderNumber: string; total: number },
    exigirReferencia = false
  ): Promise<{
    resposta: 'ok' | 'valor_menor' | 'negado' | 'indisponivel';
    parcelado?: boolean;
  }> {
    let situacao = 'NAO_ENCONTRADA';
    try {
      let cobranca = await this.asaas.getPayment(paymentId, PRAZO_NO_WEBHOOK_MS);
      // O aviso pode chegar um instante antes de a consulta enxergar o pagamento.
      if (!ASAAS_PAID_STATUSES.has(cobranca.status) && !ASAAS_DEVOLVIDO.has(cobranca.status)) {
        await new Promise((resolve) => setTimeout(resolve, this.esperaDaConferenciaMs));
        cobranca = await this.asaas.getPayment(paymentId, PRAZO_NO_WEBHOOK_MS);
      }

      situacao = cobranca.status;
      const deOutroPedido = exigirReferencia && cobranca.externalReference !== order.id;
      if (deOutroPedido) situacao = 'DE_OUTRO_PEDIDO';
      if (!deOutroPedido && !cobranca.deleted && ASAAS_PAID_STATUSES.has(cobranca.status)) {
        // Parcelado: a cobrança é uma parcela, e o total mora no parcelamento.
        const valor = cobranca.installment
          ? await this.asaas
              .getInstallment(cobranca.installment, PRAZO_NO_WEBHOOK_MS)
              .then((p) => p.value)
              .catch(() => undefined)
          : cobranca.value;
        const menor = typeof valor === 'number' && valor < order.total - TOLERANCIA_DE_VALOR;
        return {
          resposta: menor ? 'valor_menor' : 'ok',
          parcelado: Boolean(cobranca.installment),
        };
      }
    } catch (err) {
      if (!(err instanceof AsaasRecusou && err.statusDoAsaas === 404)) {
        this.logger.warn(`Pagamento ${paymentId} não pôde ser conferido no Asaas: ${err}`);
        return { resposta: 'indisponivel' };
      }
    }

    this.logger.error(
      `Aviso de pagamento ${paymentId} NÃO confirmado pelo Asaas (${situacao}). ` +
        `O pedido ${order.orderNumber} não foi marcado como pago.`
    );
    await this.alertarEquipe(`Pagamento não confirmado: ${order.orderNumber}`, [
      `Chegou um aviso de pagamento do pedido ${order.orderNumber} (${reais(order.total)}), mas a ` +
        'consulta ao Asaas não confirma. O pedido NÃO foi marcado como pago.',
      'Confira a cobrança no painel do Asaas. Se ela estiver mesmo paga, marque o pedido como pago.',
    ]);
    // O Asaas não reenvia aviso que respondemos: quem volta a perguntar somos nós.
    if (situacao !== 'DE_OUTRO_PEDIDO') await this.agendarReconferencia(order.id, paymentId);
    return { resposta: 'negado' };
  }

  private async agendarReconferencia(orderId: string, paymentId: string) {
    await this.prisma.checkoutLock
      .createMany({
        data: [
          {
            key: `${RECONFERIR}${orderId}:${paymentId}`,
            kind: 'reconferir',
            expiresAt: new Date(Date.now() + RECONFERIR_POR_MS),
          },
        ],
        skipDuplicates: true,
      })
      .catch((err) => this.logger.error(`Reconferência do pedido ${orderId} não agendada: ${err}`));
  }

  /**
   * Volta a perguntar ao Asaas pelos avisos que ele não confirmou na hora. Roda
   * com as tarefas periódicas: sem isto, um atraso de segundos do lado de lá
   * deixaria um pedido pago em "aguardando" para sempre.
   */
  async reconferirPagamentos(): Promise<number> {
    const pendentes = await this.prisma.checkoutLock.findMany({
      where: { kind: 'reconferir', expiresAt: { gt: new Date() } },
      take: 20,
    });
    let confirmados = 0;
    for (const { key } of pendentes) {
      const [orderId, paymentId] = key.slice(RECONFERIR.length).split(':');
      try {
        const order = await this.prisma.order.findUnique({
          where: { id: orderId },
          select: { status: true },
        });
        if (order?.status === 'aguardando_pagamento') {
          const cobranca = await this.asaas.getPayment(paymentId);
          if (!ASAAS_PAID_STATUSES.has(cobranca.status)) continue;
          await this.markPaidByAsaasPaymentId(paymentId, orderId);
          confirmados += 1;
        }
        await this.prisma.checkoutLock.deleteMany({ where: { key } });
      } catch (err) {
        this.logger.warn(`Pedido ${orderId}: pagamento ainda sem reconferência: ${err}`);
      }
    }
    return confirmados;
  }

  /** Campo, e não constante, para o teste não esperar de verdade. */
  private esperaDaConferenciaMs = 1500;

  /**
   * O cartão não passou, e o Asaas só avisou depois: a cliente falhou na
   * confirmação do banco, ou a análise de risco reprovou.
   *
   * Desfaz o pedido só quando a tentativa acabou de verdade. Recusa na fatura do
   * Asaas não desfaz nada: a cliente continua naquela tela, com outro cartão ou
   * Pix à mão, e apagar a cobrança tiraria o chão dela.
   */
  async cartaoNaoAprovado(
    asaasPaymentId: string,
    aviso: { event: string; eventId?: string; externalReference?: string }
  ) {
    const order =
      (await this.prisma.order.findFirst({ where: { asaasPaymentId } })) ??
      (aviso.externalReference
        ? await this.prisma.order.findFirst({
            where: { id: aviso.externalReference },
          })
        : null);
    if (!order) {
      this.logger.warn(`${aviso.event} da cobrança ${asaasPaymentId}: nenhum pedido corresponde.`);
      return null;
    }

    await this.protecao.registrarRecusaAvisada(
      { email: order.customerEmail, documento: order.customerDocument },
      aviso.eventId ?? `${aviso.event}:${asaasPaymentId}`
    );

    // Só a compra que nasceu no cartão: Pix e boleto continuam pagáveis na fatura.
    const reprovado =
      aviso.event === 'PAYMENT_REPROVED_BY_RISK_ANALYSIS' && order.paymentMethod === 'cartao';
    if (order.status !== 'aguardando_pagamento' || !(order.awaiting3ds || reprovado)) return order;

    // Quem decide é o Asaas, não a ordem em que os avisos chegaram.
    const cobranca = await this.asaas
      .getPayment(asaasPaymentId, PRAZO_NO_WEBHOOK_MS)
      .catch(() => null);
    if (!cobranca) {
      // Sem resposta não é "não pagou": cancelar aqui podia desfazer uma compra paga.
      await this.alertarEquipe(`Conferir no Asaas: pedido ${order.orderNumber}`, [
        `O Asaas avisou que o cartão do pedido ${order.orderNumber} não passou, mas não respondeu ` +
          'quando a loja foi conferir. O pedido continua aguardando pagamento.',
        'Veja a cobrança no painel do Asaas: se não estiver paga, cancele o pedido.',
      ]);
      return order;
    }
    if (ASAAS_PAID_STATUSES.has(cobranca.status)) {
      return this.markPaidByAsaasPaymentId(asaasPaymentId, order.id, {
        conferido: true,
      });
    }

    // Pedido aguardando não segura peça nem cupom: basta fechar.
    const { count } = await this.prisma.order.updateMany({
      where: { id: order.id, status: 'aguardando_pagamento' },
      data: { status: 'cancelado', awaiting3ds: false },
    });
    if (count === 0) return order;
    await this.cancelarCobrancas(order);

    if (reprovado) {
      await this.alertarEquipe(`Compra reprovada na análise do Asaas: ${order.orderNumber}`, [
        `A análise de risco do Asaas reprovou o cartão do pedido ${order.orderNumber} ` +
          `(${order.customerName}, ${reais(order.total)}). O pedido foi cancelado e nada foi cobrado.`,
        'A cliente ainda não sabe: se a compra parecer verdadeira, ofereça o Pix.',
      ]);
    }
    return order;
  }

  /**
   * E-mail para a equipe sobre dinheiro que pede decisão. Nunca derruba quem
   * chamou: é aviso dentro de webhook, e webhook que falha o Asaas reenvia e,
   * depois de várias falhas, suspende a fila inteira.
   */
  private async alertarEquipe(titulo: string, linhas: string[]) {
    try {
      await this.emailService.sendMoneyAlert({ titulo, linhas });
    } catch (erro) {
      this.logger.error(`Alerta "${titulo}" não saiu por e-mail: ${erro}`);
    }
  }

  /**
   * Avisa a equipe das peças pagas acima do saldo. Só depois do commit da
   * transação que debitou — ver `FaltaRegistrada`. Lista vazia não manda nada:
   * aviso que chega toda venda vira ruído e para de ser lido.
   */
  private async alertarFaltas(orderNumber: string, faltas: FaltaRegistrada[]) {
    if (faltas.length === 0) return;
    await this.alertarEquipe(
      `Venda acima do estoque — pedido ${orderNumber}`,
      faltas.map(
        (f) =>
          `${f.produto} (${f.cor}/${f.tamanho}): pagas ${f.pagas}, havia ${f.havia}. ` +
          `Faltam ${pecasFaltando(f.pagas, f.havia)} peça(s) para entregar este pedido.`
      )
    );
  }

  /**
   * Cancela o pedido a partir de um evento do Asaas e devolve as peças.
   *
   * `expired` marca o vencimento de boleto, que é diferente de estorno e de
   * chargeback: ele só diz que ninguém pagou aquele boleto. Se o pedido já
   * está pago ou enviado, foi pago por outro caminho (Pix, transferência, a
   * lojista marcou na mão) — cancelar aí virava o pedido postado em
   * "cancelado" e devolvia ao estoque uma peça que já saiu de casa.
   */
  async markCancelledByAsaasPaymentId(
    asaasPaymentId: string,
    options: { expired?: boolean; event?: string } = {}
  ) {
    const order = await this.prisma.order.findFirst({
      where: { asaasPaymentId },
      include: { items: true },
    });
    if (!order || order.status === 'cancelado') return order;

    if (options.expired && order.status !== 'aguardando_pagamento') {
      this.logger.warn(
        `Boleto do pedido ${order.orderNumber} venceu, mas ele já está "${order.status}". ` +
          'Cancelamento ignorado: pagamento veio por outro caminho.'
      );
      return order;
    }

    // Pedido pago ou enviado não é cancelado por evento do Asaas, nenhum.
    //
    // O código passou a aceitar que um pedido tenha duas cobranças (uma criada
    // e perdida, outra gerada como segunda via) e que a cliente pague a que o
    // banco não conhecia. O log pede para a lojista conferir a duplicidade —
    // e o que ela faz é apagar a cobrança sobrando no painel do Asaas. Isso
    // dispara PAYMENT_DELETED da cobrança vinculada, e o pedido pago era
    // cancelado com o estoque devolvido, às vezes de peça já postada.
    //
    // Estorno e chargeback de verdade continuam chegando aqui e ficam no log:
    // desfazer uma venda entregue é decisão de gente, não de webhook.
    if (DEBITED_STATUSES.has(order.status)) {
      this.logger.error(
        `Evento de cancelamento no pedido ${order.orderNumber}, que está "${order.status}". ` +
          'Ignorado de propósito — conferir no Asaas e resolver na mão se for estorno real.'
      );
      // Chargeback e estorno feito direto no Asaas são dinheiro saindo de um
      // pedido que a loja considera pago — talvez já postado. Isso pede alguém.
      // PAYMENT_DELETED não avisa: é a própria lojista apagando cobrança
      // duplicada, como o log de duplicidade pede.
      const tipo =
        options.event === 'PAYMENT_CHARGEBACK_REQUESTED'
          ? 'Chargeback'
          : options.event === 'PAYMENT_REFUNDED'
            ? 'Estorno no Asaas'
            : null;
      if (tipo) {
        // Ainda não postado: segura. A peça não sai atrás de um dinheiro que voltou.
        await this.prisma.order.updateMany({
          where: { id: order.id, status: 'pago' },
          data: {
            reviewStatus: 'pendente',
            reviewedAt: null,
            reviewReasons: [...new Set([...(order.reviewReasons ?? []), 'pagamento_devolvido'])],
          },
        });
        await this.alertarEquipe(`${tipo} no pedido ${order.orderNumber}`, [
          `O Asaas avisou ${tipo.toLowerCase()} na cobrança ${asaasPaymentId}, do pedido ` +
            `${order.orderNumber} (${order.customerName}, ${reais(order.total)}).`,
          `O pedido está "${order.status}" e NÃO foi mexido: estoque e status continuam como estavam.`,
          tipo === 'Chargeback'
            ? 'A cliente contestou a compra no cartão. Responda a contestação no painel do Asaas ' +
              '(comprovante de entrega, rastreio, conversa) dentro do prazo, ou o valor é perdido.'
            : 'Se o estorno foi combinado com a cliente, cancele o pedido no painel; se ninguém ' +
              'fez esse estorno, confira o painel do Asaas agora.',
        ]);
      }
      return order;
    }

    const cancelled = await this.prisma.$transaction(async (tx) => {
      // A peça e o uso do cupom voltam juntos: cancelamento não pode ir
      // secando o cupom com vendas desfeitas.
      await this.syncStock(tx, order, 'cancelado');
      await this.syncCouponUsage(tx, order, 'cancelado');

      return tx.order.update({ where: { id: order.id }, data: { status: 'cancelado' } });
    });

    // Quem gerou boleto e não pagou desistiu por atrito, não por preço: vale
    // um convite de volta. Fora da transação de propósito — falha de e-mail
    // não pode desfazer o cancelamento nem prender o estoque.
    if (options.expired && order.customerEmail) {
      await this.emailService
        .sendBoletoExpired({ ...order, customerEmail: order.customerEmail })
        .catch((err) => this.logger.error(`Falha no e-mail de boleto vencido: ${err}`));
    }

    return cancelled;
  }

  async remove(id: string) {
    // `findOne` só para dar 404 com a mensagem de sempre quando o id não
    // existe. O que vale para mexer no estoque é a releitura DENTRO da
    // transação, abaixo.
    await this.findOne(id);

    const apagado = await this.prisma.$transaction(async (tx) => {
      /**
       * O status tem que ser lido aqui dentro, e não antes.
       *
       * Quem decide se a peça volta ao estoque é `holdsStock`, que olha o
       * status do pedido. Lendo fora da transação, o status podia estar velho:
       * a lojista abre um pedido "aguardando pagamento" e clica em apagar no
       * instante em que o `PAYMENT_RECEIVED` chega. O webhook vence, debita a
       * peça e marca "pago"; esta transação, com "aguardando pagamento" na mão,
       * conclui que o pedido não segurava nada — e apaga o pedido sem devolver
       * a peça. O estoque fica com uma unidade a menos para sempre, sem pedido
       * nenhum que explique onde ela foi.
       *
       * A releitura resolve as duas pontas: pega o status atual e, se outro
       * caminho já apagou o pedido, não há o que fazer.
       */
      const atual = await tx.order.findUnique({ where: { id }, include: { items: true } });
      if (!atual) {
        this.logger.warn(`Pedido ${id} já havia sido apagado por outro caminho.`);
        return;
      }

      // Apagar um pedido equivale a cancelá-lo: se ele segurava peça, devolve.
      // O uso do cupom volta junto — devolvia a peça e não o cupom, então um
      // cupom de 50 usos morria antes da hora sem ninguém entender por quê.
      await this.syncStock(tx, atual, 'cancelado');
      await this.syncCouponUsage(tx, atual, 'cancelado');
      await tx.orderItem.deleteMany({ where: { orderId: id } });
      await tx.order.delete({ where: { id } });
      return atual;
    });

    if (apagado && !DEBITED_STATUSES.has(apagado.status)) {
      await this.cancelarCobrancas(apagado);
    }

    return { deleted: true };
  }
}
