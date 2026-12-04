import { forwardRef, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { randomBytes } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { EmailService } from '../email/email.service';
import { linhaCsv } from './csv';
import { CupomDeBoasVindas, ProdutoDaVitrine } from '../email/email-templates';

const SETTINGS_ID = 'singleton';
export const DIA_MS = 24 * 60 * 60 * 1000;

/** Os mesmos status que contam como dinheiro recebido no resto da API. */
const STATUS_PAGOS = ['pago', 'enviado'];
/**
 * Lote pequeno e espaçado: o varredor roda numa função serverless com tempo
 * contado, e o Resend tem limite de requisições por segundo para o time
 * inteiro — o mesmo limite do "pagamento aprovado", que não tem segunda
 * tentativa. 40 envios com meio segundo entre eles cabem folgados numa rodada.
 */
const LOTE = 40;
const PAUSA_ENTRE_ENVIOS_MS = 500;

type Etapa = 'd0' | 'd3' | 'd7';

/** O que o varredor precisa de uma inscrita para mandar a etapa dela. */
interface InscritaDevida {
  id: string;
  email: string;
  unsubscribeToken: string;
  step: string;
  nextSendAt: Date | null;
  createdAt?: Date;
}

type Desfecho = 'enviado' | 'pulado' | 'falhou' | 'ocupada';

function novoToken(): string {
  return randomBytes(24).toString('base64url');
}

export interface InscritaNoPainel {
  id: string;
  email: string;
  source: string;
  createdAt: Date;
  unsubscribedAt: Date | null;
  step: string;
  jaComprou: boolean;
}

export interface PainelDaNewsletter {
  inscritas: InscritaNoPainel[];
  /** `motivo`: por que o cupom não vale, em frase para a tela do admin. */
  cupom: { code: string | null; percent: number; valido: boolean; motivo: string | null };
}

export interface AvaliacaoDoCupom {
  cupom: CupomDeBoasVindas | null;
  motivo: string | null;
}

@Injectable()
export class NewsletterService {
  private readonly logger = new Logger(NewsletterService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(forwardRef(() => EmailService))
    private readonly email: EmailService
  ) {}

  /** Pausa entre envios. Propriedade para os testes trocarem e não dormirem. */
  esperar: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  /**
   * O cupom só existe para a newsletter se o de Cupons der exatamente o que os
   * e-mails prometem: ativo, dentro das datas, de porcentagem com o mesmo
   * percentual daqui, com usos sobrando e marcado "só primeira compra" (o D0
   * diz que vale uma vez por CPF, para quem ainda não comprou). Prometer um
   * desconto que o carrinho não dá é pior do que não prometer nada.
   */
  async cupomDeBoasVindas(agora = new Date()): Promise<CupomDeBoasVindas | null> {
    return (await this.avaliarCupomDeBoasVindas(agora)).cupom;
  }

  /** O mesmo, dizendo por que o cupom não vale — para a tela do admin. */
  async avaliarCupomDeBoasVindas(agora = new Date()): Promise<AvaliacaoDoCupom> {
    const s = await this.prisma.storeSettings.findUnique({
      where: { id: SETTINGS_ID },
      select: { welcomeCouponCode: true, welcomeCouponPercent: true },
    });
    const code = s?.welcomeCouponCode?.trim().toUpperCase();
    const percent = s?.welcomeCouponPercent ?? 0;
    const sem = (motivo: string | null): AvaliacaoDoCupom => ({ cupom: null, motivo });
    if (!code) return sem(null);
    if (percent <= 0) return sem('Informe o percentual do cupom.');

    const cupom = await this.prisma.coupon.findUnique({
      where: { code },
      select: {
        active: true,
        startsAt: true,
        expiresAt: true,
        discountType: true,
        discountValue: true,
        usageLimit: true,
        usageCount: true,
        firstPurchaseOnly: true,
      },
    });
    if (!cupom) return sem(`${code} não existe em Cupons.`);
    if (!cupom.active) return sem(`${code} está inativo em Cupons.`);
    if ((cupom.startsAt && cupom.startsAt > agora) || (cupom.expiresAt && cupom.expiresAt <= agora)) {
      return sem(`${code} está fora das datas de validade em Cupons.`);
    }
    if (cupom.discountType !== 'percentage') {
      return sem(`${code} não é de porcentagem em Cupons, e os e-mails prometem ${percent}%.`);
    }
    if (cupom.discountValue !== percent) {
      return sem(`${code} dá ${cupom.discountValue}% em Cupons, mas aqui está ${percent}%. Deixe os dois iguais.`);
    }
    if (cupom.usageLimit !== null && cupom.usageCount >= cupom.usageLimit) {
      return sem(`${code} atingiu o limite de usos em Cupons.`);
    }
    if (!cupom.firstPurchaseOnly) {
      return sem(
        `${code} não está marcado como "só primeira compra" em Cupons, e o e-mail promete que vale uma vez por CPF, para quem ainda não comprou.`
      );
    }
    return { cupom: { code, percent }, motivo: null };
  }

  /**
   * Cadastro pela home. A resposta é sempre a mesma — novo, repetido ou de
   * volta —, para o formulário não virar um jeito de descobrir quem está na
   * lista. Repetido não recomeça a sequência nem ganha outro cupom.
   */
  async subscribe(emailBruto: string, source = 'home', agora = new Date()): Promise<{ ok: true }> {
    const email = emailBruto.trim().toLowerCase();

    const existente = await this.prisma.newsletterSubscriber.findUnique({ where: { email } });
    if (existente) {
      if (existente.unsubscribedAt) {
        await this.prisma.newsletterSubscriber.update({
          where: { id: existente.id },
          data: { unsubscribedAt: null, consentedAt: agora },
        });
      }
      return { ok: true };
    }

    let criada: InscritaDevida;
    try {
      // Nasce na etapa D0, vencida agora: se o envio abaixo falhar, o varredor
      // tenta de novo na próxima rodada. Só passa para o D3 depois do D0.
      criada = await this.prisma.newsletterSubscriber.create({
        data: {
          email,
          source,
          consentedAt: agora,
          step: 'd0',
          nextSendAt: agora,
          unsubscribeToken: novoToken(),
        },
      });
    } catch (erro) {
      // Dois cliques ao mesmo tempo: o outro já gravou e já mandou o D0.
      if ((erro as { code?: string }).code === 'P2002') return { ok: true };
      throw erro;
    }

    // D0 na hora, e não no cron: a pessoa acabou de pedir o cupom e está com a
    // loja aberta. Falha de e-mail não pode parecer falha de cadastro.
    try {
      const cupom = await this.cupomDeBoasVindas(agora);
      await this.processar(criada, agora, { cupom, vitrine: async () => [] });
    } catch (erro) {
      this.logger.error(`Boas-vindas da newsletter falhou para a inscrita ${criada.id}: ${erro}`);
    }
    return { ok: true };
  }

  /** Um clique, sem login. Clicar de novo no mesmo link continua dando certo. */
  async unsubscribe(token: string, agora = new Date()): Promise<{ email: string }> {
    const inscrita = await this.prisma.newsletterSubscriber.findUnique({ where: { unsubscribeToken: token } });
    if (!inscrita) throw new NotFoundException('Link não encontrado');
    if (!inscrita.unsubscribedAt) {
      await this.prisma.newsletterSubscriber.update({
        where: { id: inscrita.id },
        data: { unsubscribedAt: agora },
      });
    }
    return { email: inscrita.email };
  }

  /**
   * "Saiu sem querer? Voltar para a lista", na página de descadastro. Pelo
   * token, e não pelo e-mail: só quem tem o link do próprio e-mail desfaz a
   * própria saída. Não recomeça a sequência nem manda nada.
   */
  async voltarPorToken(token: string, agora = new Date()): Promise<{ ok: true }> {
    const inscrita = await this.prisma.newsletterSubscriber.findUnique({ where: { unsubscribeToken: token } });
    if (!inscrita) throw new NotFoundException('Link não encontrado');
    if (inscrita.unsubscribedAt) {
      await this.prisma.newsletterSubscriber.update({
        where: { id: inscrita.id },
        data: { unsubscribedAt: null, consentedAt: agora },
      });
    }
    return { ok: true };
  }

  /**
   * D0 que falhou no cadastro, D3 e D7, no varredor de 30 em 30 minutos. Cada
   * inscrita é independente: se o envio de uma falha, a etapa dela volta a
   * ser como estava e é tentada na próxima rodada; as outras seguem.
   */
  async runScheduled(agora = new Date()): Promise<{ enviados: number; pulados: number; falhas: number }> {
    const resultado = { enviados: 0, pulados: 0, falhas: 0 };
    const devidas = await this.prisma.newsletterSubscriber.findMany({
      where: { unsubscribedAt: null, step: { in: ['d0', 'd3', 'd7'] }, nextSendAt: { lte: agora } },
      orderBy: { nextSendAt: 'asc' },
      take: LOTE,
    });
    if (devidas.length === 0) return resultado;

    const cupom = await this.cupomDeBoasVindas(agora);
    let vitrine: ProdutoDaVitrine[] | null = null;
    const contexto = {
      cupom,
      vitrine: async () => (vitrine ??= await this.maisVendidas(agora)),
    };

    let tentouAntes = false;
    for (const inscrita of devidas) {
      // Espaça só entre chamadas ao Resend; pulos não gastam o limite.
      if (tentouAntes) await this.esperar(PAUSA_ENTRE_ENVIOS_MS);
      const desfecho = await this.processar(inscrita, agora, contexto);
      tentouAntes = desfecho === 'enviado' || desfecho === 'falhou';
      if (desfecho === 'enviado') resultado.enviados++;
      else if (desfecho === 'pulado') resultado.pulados++;
      else if (desfecho === 'falhou') resultado.falhas++;
    }
    return resultado;
  }

  /** Para onde a inscrita vai depois desta etapa (enviada ou pulada). */
  private proximaEtapa(inscrita: InscritaDevida, agora: Date): { step: string; nextSendAt: Date | null } {
    if (inscrita.step === 'd0') {
      // 3 dias depois do cadastro, como sempre; mas, se o D0 atrasou dias, o
      // D3 não chega colado nele.
      const base = (inscrita.createdAt ?? agora).getTime();
      return { step: 'd3', nextSendAt: new Date(Math.max(base + 3 * DIA_MS, agora.getTime() + DIA_MS)) };
    }
    if (inscrita.step === 'd3') return { step: 'd7', nextSendAt: new Date(agora.getTime() + 4 * DIA_MS) };
    return { step: 'fim', nextSendAt: null };
  }

  /**
   * Uma etapa de uma inscrita. Primeiro reserva: avança a etapa só se ela
   * ainda estiver como foi lida — duas rodadas sobrepostas (cron duplicado,
   * rodada manual) não mandam o mesmo e-mail duas vezes. Se o envio falhar,
   * devolve a etapa como estava, para a próxima rodada tentar de novo.
   */
  private async processar(
    inscrita: InscritaDevida,
    agora: Date,
    contexto: { cupom: CupomDeBoasVindas | null; vitrine: () => Promise<ProdutoDaVitrine[]> }
  ): Promise<Desfecho> {
    const etapa = inscrita.step as Etapa;
    const reserva = await this.prisma.newsletterSubscriber.updateMany({
      where: { id: inscrita.id, step: etapa, nextSendAt: inscrita.nextSendAt, unsubscribedAt: null },
      data: this.proximaEtapa(inscrita, agora),
    });
    if (reserva.count !== 1) return 'ocupada';

    try {
      let r: 'enviado' | 'desligado' | 'falhou' | 'comprou';
      if (etapa === 'd7') {
        // D7: quem já comprou não precisa de "ainda escolhendo?".
        const pedidosPagos = await this.prisma.order.count({
          where: {
            customerEmail: { equals: inscrita.email, mode: 'insensitive' },
            status: { in: STATUS_PAGOS },
          },
        });
        r =
          pedidosPagos > 0
            ? 'comprou'
            : await this.email.sendNewsletter('d7', inscrita.email, {
                token: inscrita.unsubscribeToken,
                cupom: contexto.cupom,
                produtos: await contexto.vitrine(),
              });
      } else {
        r = await this.email.sendNewsletter(etapa, inscrita.email, {
          token: inscrita.unsubscribeToken,
          cupom: contexto.cupom,
        });
      }
      if (r === 'falhou') {
        this.logger.error(`Newsletter ${etapa} não saiu para a inscrita ${inscrita.id}; fica para a próxima rodada.`);
        await this.devolver(inscrita);
        return 'falhou';
      }
      return r === 'enviado' ? 'enviado' : 'pulado';
    } catch (erro) {
      this.logger.error(`Newsletter ${etapa} falhou para a inscrita ${inscrita.id}: ${erro}`);
      await this.devolver(inscrita);
      return 'falhou';
    }
  }

  private async devolver(inscrita: InscritaDevida): Promise<void> {
    await this.prisma.newsletterSubscriber
      .update({ where: { id: inscrita.id }, data: { step: inscrita.step, nextSendAt: inscrita.nextSendAt } })
      .catch((erro) => this.logger.error(`Não consegui devolver a etapa da inscrita ${inscrita.id}: ${erro}`));
  }

  /** As 3 mais vendidas em 30 dias que têm alguma variação em estoque. */
  private async maisVendidas(agora: Date): Promise<ProdutoDaVitrine[]> {
    const grupos = await this.prisma.orderItem.groupBy({
      by: ['productId'],
      where: { order: { status: { in: STATUS_PAGOS }, createdAt: { gte: new Date(agora.getTime() - 30 * DIA_MS) } } },
      _sum: { quantity: true },
      orderBy: { _sum: { quantity: 'desc' } },
      take: 20,
    });
    const ids = grupos.map((g) => g.productId);
    if (ids.length === 0) return [];

    const produtos = await this.prisma.product.findMany({
      where: { id: { in: ids }, active: true, variants: { some: { stock: { gt: 0 } } } },
      select: { id: true, name: true, slug: true, price: true },
    });
    const porId = new Map(produtos.map((p) => [p.id, p]));
    return ids
      .map((id) => porId.get(id))
      .filter((p): p is NonNullable<typeof p> => Boolean(p))
      .slice(0, 3)
      .map(({ name, slug, price }) => ({ name, slug, price }));
  }

  async painel(agora = new Date()): Promise<PainelDaNewsletter> {
    const inscritas = await this.prisma.newsletterSubscriber.findMany({
      orderBy: { createdAt: 'desc' },
      select: { id: true, email: true, source: true, createdAt: true, unsubscribedAt: true, step: true },
    });
    const compradoras = inscritas.length
      ? await this.prisma.order.findMany({
          where: {
            customerEmail: { in: inscritas.map((i) => i.email), mode: 'insensitive' },
            status: { in: STATUS_PAGOS },
          },
          select: { customerEmail: true },
          distinct: ['customerEmail'],
        })
      : [];
    const comprou = new Set(compradoras.map((o) => o.customerEmail.toLowerCase()));

    const s = await this.prisma.storeSettings.findUnique({
      where: { id: SETTINGS_ID },
      select: { welcomeCouponCode: true, welcomeCouponPercent: true },
    });
    const avaliacao = await this.avaliarCupomDeBoasVindas(agora);

    return {
      inscritas: inscritas.map((i) => ({ ...i, jaComprou: comprou.has(i.email.toLowerCase()) })),
      cupom: {
        code: s?.welcomeCouponCode?.trim().toUpperCase() || null,
        percent: s?.welcomeCouponPercent ?? 0,
        valido: avaliacao.cupom !== null,
        motivo: avaliacao.motivo,
      },
    };
  }

  /** Para público personalizado no Meta. Só ativas: quem saiu não pode ir. */
  async exportarCsv(): Promise<{ csv: string }> {
    const { inscritas } = await this.painel();
    const linhas = inscritas
      .filter((i) => !i.unsubscribedAt)
      .map((i) => linhaCsv([i.email, i.createdAt.toISOString().slice(0, 10), i.jaComprou ? 'sim' : 'nao']));
    return { csv: [linhaCsv(['email', 'inscrita_em', 'ja_comprou']), ...linhas].join('\n') + '\n' };
  }
}
