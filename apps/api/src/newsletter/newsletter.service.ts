import { forwardRef, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { randomBytes } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { EmailService } from '../email/email.service';
import { CupomDeBoasVindas } from '../email/email-templates';

const SETTINGS_ID = 'singleton';
export const DIA_MS = 24 * 60 * 60 * 1000;

function novoToken(): string {
  return randomBytes(24).toString('base64url');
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
}
