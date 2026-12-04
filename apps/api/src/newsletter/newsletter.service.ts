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
const LOTE = 100;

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
  cupom: { code: string | null; percent: number; valido: boolean };
}

@Injectable()
export class NewsletterService {
  private readonly logger = new Logger(NewsletterService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(forwardRef(() => EmailService))
    private readonly email: EmailService
  ) {}

  /**
   * O cupom só existe para a newsletter se existir em Cupons, ativo e dentro
   * das datas. Prometer um código que dá "cupom inválido" no carrinho é pior
   * do que não prometer nada.
   */
  async cupomDeBoasVindas(agora = new Date()): Promise<CupomDeBoasVindas | null> {
    const s = await this.prisma.storeSettings.findUnique({
      where: { id: SETTINGS_ID },
      select: { welcomeCouponCode: true, welcomeCouponPercent: true },
    });
    const code = s?.welcomeCouponCode?.trim().toUpperCase();
    const percent = s?.welcomeCouponPercent ?? 0;
    if (!code || percent <= 0) return null;

    const cupom = await this.prisma.coupon.findUnique({
      where: { code },
      select: { active: true, startsAt: true, expiresAt: true },
    });
    if (!cupom || !cupom.active) return null;
    if (cupom.startsAt && cupom.startsAt > agora) return null;
    if (cupom.expiresAt && cupom.expiresAt <= agora) return null;
    return { code, percent };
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

    let criada: { email: string; unsubscribeToken: string };
    try {
      criada = await this.prisma.newsletterSubscriber.create({
        data: {
          email,
          source,
          consentedAt: agora,
          step: 'd3',
          nextSendAt: new Date(agora.getTime() + 3 * DIA_MS),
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
      await this.email.sendNewsletter('d0', criada.email, { token: criada.unsubscribeToken, cupom });
    } catch (erro) {
      this.logger.error(`Boas-vindas da newsletter falhou para ${criada.email}: ${erro}`);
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
   * D3 e D7, no varredor de 30 em 30 minutos. Cada inscrita é independente:
   * se o envio de uma falha, a etapa dela fica como está e volta na próxima
   * rodada; as outras seguem.
   */
  async runScheduled(agora = new Date()): Promise<{ enviados: number; pulados: number; falhas: number }> {
    const resultado = { enviados: 0, pulados: 0, falhas: 0 };
    const devidas = await this.prisma.newsletterSubscriber.findMany({
      where: { unsubscribedAt: null, step: { in: ['d3', 'd7'] }, nextSendAt: { lte: agora } },
      orderBy: { nextSendAt: 'asc' },
      take: LOTE,
    });
    if (devidas.length === 0) return resultado;

    const cupom = await this.cupomDeBoasVindas(agora);
    let vitrine: ProdutoDaVitrine[] | null = null;

    for (const inscrita of devidas) {
      try {
        if (inscrita.step === 'd3') {
          const r = await this.email.sendNewsletter('d3', inscrita.email, { token: inscrita.unsubscribeToken, cupom });
          if (r === 'falhou') {
            resultado.falhas++;
            continue;
          }
          await this.prisma.newsletterSubscriber.update({
            where: { id: inscrita.id },
            data: { step: 'd7', nextSendAt: new Date(agora.getTime() + 4 * DIA_MS) },
          });
          resultado[r === 'enviado' ? 'enviados' : 'pulados']++;
          continue;
        }

        // D7: quem já comprou não precisa de "ainda escolhendo?".
        const pedidosPagos = await this.prisma.order.count({
          where: {
            customerEmail: { equals: inscrita.email, mode: 'insensitive' },
            status: { in: STATUS_PAGOS },
          },
        });
        let r: 'enviado' | 'desligado' | 'falhou' | 'comprou' = 'comprou';
        if (pedidosPagos === 0) {
          vitrine ??= await this.maisVendidas(agora);
          r = await this.email.sendNewsletter('d7', inscrita.email, {
            token: inscrita.unsubscribeToken,
            cupom,
            produtos: vitrine,
          });
        }
        if (r === 'falhou') {
          resultado.falhas++;
          continue;
        }
        await this.prisma.newsletterSubscriber.update({
          where: { id: inscrita.id },
          data: { step: 'fim', nextSendAt: null },
        });
        resultado[r === 'enviado' ? 'enviados' : 'pulados']++;
      } catch (erro) {
        resultado.falhas++;
        this.logger.error(`Newsletter ${inscrita.step} falhou para ${inscrita.email}: ${erro}`);
      }
    }
    return resultado;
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
    const valido = (await this.cupomDeBoasVindas(agora)) !== null;

    return {
      inscritas: inscritas.map((i) => ({ ...i, jaComprou: comprou.has(i.email.toLowerCase()) })),
      cupom: {
        code: s?.welcomeCouponCode?.trim().toUpperCase() || null,
        percent: s?.welcomeCouponPercent ?? 0,
        valido,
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
