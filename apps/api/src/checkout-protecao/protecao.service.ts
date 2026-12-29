import { ForbiddenException, HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { EmailService } from '../email/email.service';
import { PrismaService } from '../prisma/prisma.service';
import { identificar, IdentidadeEmCodigo } from './identidade';
import { lerLimites } from './limites';
import { Motivo } from './motivos';
import { TurnstileService } from './turnstile.service';

const MINUTO = 60_000;

/** Tentativas que não contam: não chegaram ao cartão, ou a lojista perdoou. */
const NAO_CONTAM = ['nao_cobrada', 'bloqueada', 'liberada'];

export type ResultadoDaTentativa = 'aprovada' | 'pendente' | 'recusada' | 'nao_cobrada';

export interface Comprador {
  metodo: 'pix' | 'cartao' | 'boleto';
  email: string;
  documento: string;
  ip?: string;
  captchaToken?: string;
}

export interface Avaliacao {
  /** Nulo quando a contagem não pôde ser gravada. */
  tentativaId: string | null;
  identidade: IdentidadeEmCodigo;
  /** O que há de suspeito. Vazio é a compra normal. */
  motivos: Motivo[];
}

/**
 * Freio contra teste de cartão no checkout.
 *
 * Quem testa cartões roubados usa lojas pequenas: manda dezenas de números e
 * anota os que passam. A loja paga por isso em tarifa, contestação e reputação
 * no meio de pagamento.
 *
 * **Vale para o cartão.** Pix e boleto não testam cartão nenhum, e ficam abertos
 * como saída para a cliente de verdade que o banco recusou três vezes: ela lê
 * "pague com Pix" em vez de encontrar a porta fechada. Neles só existe um teto
 * de pedidos por conexão.
 *
 * **Defeito nosso não fecha a loja.** Se a contagem ou a verificação anti-robô
 * falharem, a compra segue e o pedido fica separado para revisão antes do envio.
 * Fechar o checkout porque um serviço externo caiu custaria mais que a fraude.
 */
@Injectable()
export class ProtecaoDoCheckout {
  private readonly logger = new Logger(ProtecaoDoCheckout.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly turnstile: TurnstileService,
    private readonly emailService: EmailService
  ) {}

  /** Lança quando a compra não deve seguir; senão devolve o que registrar depois. */
  async avaliar(comprador: Comprador): Promise<Avaliacao> {
    const identidade = identificar(comprador);
    const motivos: Motivo[] = [];
    const cartao = comprador.metodo === 'cartao';

    // Antes de contar: robô reprovado aqui não gasta tentativa de ninguém.
    if (cartao && this.turnstile.chaveDoSite()) {
      const captcha = await this.turnstile.conferir(comprador.captchaToken);
      if (captcha === 'invalido') {
        throw new ForbiddenException({
          statusCode: HttpStatus.FORBIDDEN,
          codigo: 'captcha',
          message:
            'Não conseguimos confirmar que é você. Refaça a verificação acima do botão e tente ' +
            'de novo. Se ela não aparecer, pague com Pix ou chame a gente no WhatsApp.',
        });
      }
      if (captcha === 'indisponivel') {
        motivos.push('captcha_indisponivel');
        await this.alertar('captcha', 'Verificação anti-robô fora do ar', [
          'A loja não conseguiu falar com a verificação anti-robô do checkout. As compras no ' +
            'cartão continuam passando, e ficam separadas para revisão antes do envio.',
          'Se continuar, confira na Vercel se as duas chaves do Turnstile estão certas.',
        ]);
      }
    }

    try {
      const tentativaId = await this.contar(comprador.metodo, identidade);
      if (cartao) motivos.push(...(await this.sinais(identidade)));
      return { tentativaId, identidade, motivos };
    } catch (err) {
      if (err instanceof HttpException) throw err;
      this.logger.error(`Contagem de tentativas falhou; a compra segue: ${err}`);
      if (cartao) motivos.push('limite_indisponivel');
      return { tentativaId: null, identidade, motivos };
    }
  }

  /**
   * Grava a tentativa e só então conta.
   *
   * Contar antes de gravar deixava dez envios simultâneos lerem "zero" e
   * passarem todos. Gravando primeiro, cada um se enxerga, e no máximo o limite
   * passa — sem trava no banco.
   */
  private async contar(metodo: Comprador['metodo'], quem: IdentidadeEmCodigo): Promise<string> {
    const limites = lerLimites();
    const agora = Date.now();

    if (metodo === 'cartao') {
      const bloqueio = await this.prisma.checkoutLock.findFirst({
        where: {
          key: { in: chavesDeBloqueio(quem) },
          expiresAt: { gt: new Date(agora) },
        },
        orderBy: { expiresAt: 'desc' },
      });
      if (bloqueio) this.recusar(Math.ceil((bloqueio.expiresAt.getTime() - agora) / MINUTO));
    }

    const { id } = await this.prisma.checkoutAttempt.create({
      data: { method: metodo, ...quem },
      select: { id: true },
    });

    const conta = (onde: Prisma.CheckoutAttemptWhereInput[]) =>
      onde.length === 0
        ? Promise.resolve(0)
        : this.prisma.checkoutAttempt.count({
            where: {
              createdAt: { gte: new Date(agora - limites.janelaMin * MINUTO) },
              outcome: { notIn: NAO_CONTAM },
              ...(metodo === 'cartao' ? { method: 'cartao' } : {}),
              OR: onde,
            },
          });

    const [daPessoa, daConexao] = await Promise.all([
      metodo === 'cartao' ? conta(daMesmaPessoa(quem)) : Promise.resolve(0),
      conta(daMesmaConexao(quem)),
    ]);

    const estourou =
      metodo === 'cartao'
        ? daPessoa > limites.cartaoPorPessoa || daConexao > limites.cartaoPorConexao
        : daConexao > limites.pedidosPorConexao;

    if (estourou) {
      await this.prisma.checkoutAttempt.update({
        where: { id },
        data: { outcome: 'bloqueada' },
      });
      if (metodo === 'cartao') this.recusar(limites.janelaMin);
      throw new HttpException(
        {
          statusCode: HttpStatus.TOO_MANY_REQUESTS,
          codigo: 'limite',
          message:
            'Muitos pedidos desta conexão em pouco tempo. Espere alguns minutos ou chame a ' +
            'gente no WhatsApp.',
        },
        HttpStatus.TOO_MANY_REQUESTS
      );
    }
    return id;
  }

  private recusar(minutos: number): never {
    throw new HttpException(
      {
        statusCode: HttpStatus.TOO_MANY_REQUESTS,
        codigo: 'limite',
        message:
          `Foram muitas tentativas no cartão. Por segurança, ele fica pausado por até ${Math.max(
            1,
            minutos
          )} ` + 'minuto(s). Você pode pagar agora com Pix ou chamar a gente no WhatsApp.',
      },
      HttpStatus.TOO_MANY_REQUESTS
    );
  }

  /** O que não impede a compra, mas pede um olhar antes de postar. */
  private async sinais(quem: IdentidadeEmCodigo): Promise<Motivo[]> {
    const limites = lerLimites();
    const recentes = {
      method: 'cartao',
      createdAt: { gte: new Date(Date.now() - limites.janelaMin * MINUTO) },
    };
    const recusas = { ...recentes, outcome: 'recusada' };
    const daqui = [...daMesmaPessoa(quem), ...daMesmaConexao(quem)];

    const [minhas, daLoja, pessoas] = await Promise.all([
      daqui.length
        ? this.prisma.checkoutAttempt.count({
            where: { ...recusas, OR: daqui },
          })
        : Promise.resolve(0),
      this.prisma.checkoutAttempt.count({ where: recusas }),
      quem.ipHash
        ? this.prisma.checkoutAttempt.findMany({
            where: {
              ...recentes,
              ipHash: quem.ipHash,
              outcome: { notIn: NAO_CONTAM },
            },
            distinct: ['documentHash'],
            select: { documentHash: true },
            take: limites.pessoasPorConexaoParaRevisao,
          })
        : Promise.resolve([]),
    ]);

    const motivos: Motivo[] = [];
    if (minhas >= limites.recusasParaRevisao) motivos.push('recusas_recentes');
    if (pessoas.length >= limites.pessoasPorConexaoParaRevisao) motivos.push('varias_pessoas');
    if (daLoja >= limites.recusasDaLojaParaRevisao) motivos.push('onda_de_recusas');
    return motivos;
  }

  /** Nunca lança: a compra já se decidiu quando isto roda. */
  async registrarResultado(avaliacao: Avaliacao, resultado: ResultadoDaTentativa): Promise<void> {
    if (!avaliacao.tentativaId) return;
    try {
      await this.prisma.checkoutAttempt.update({
        where: { id: avaliacao.tentativaId },
        data: { outcome: resultado },
      });
      if (resultado === 'recusada') await this.reagirARecusa(avaliacao.identidade);
    } catch (err) {
      this.logger.error(`Resultado da tentativa não registrado (${resultado}): ${err}`);
    }
  }

  /**
   * Recusa que o Asaas avisa depois, pelo webhook. `evento` evita contar duas
   * vezes o mesmo aviso reenviado. Nunca lança: webhook que falha para a fila.
   */
  async registrarRecusaAvisada(
    comprador: { email: string; documento: string },
    evento: string
  ): Promise<void> {
    try {
      if (!(await this.travar(`evento:${evento}`, 'evento', 24 * 60))) return;
      const identidade = identificar(comprador);
      // É o desfecho de uma tentativa já contada, e ela sabe de qual conexão veio.
      const tentativa = await this.prisma.checkoutAttempt.findFirst({
        where: {
          method: 'cartao',
          outcome: 'pendente',
          // Mais antiga que isso ficaria fora da contagem logo abaixo.
          createdAt: { gte: new Date(Date.now() - lerLimites().janelaMin * MINUTO) },
          emailHash: identidade.emailHash,
          documentHash: identidade.documentHash,
        },
        orderBy: { createdAt: 'desc' },
        select: { id: true, ipHash: true },
      });
      if (tentativa) {
        await this.prisma.checkoutAttempt.update({
          where: { id: tentativa.id },
          data: { outcome: 'recusada' },
        });
      } else {
        await this.prisma.checkoutAttempt.create({
          data: { method: 'cartao', outcome: 'recusada', ...identidade },
        });
      }
      await this.reagirARecusa({
        ...identidade,
        ipHash: tentativa?.ipHash ?? identidade.ipHash,
      });
    } catch (err) {
      this.logger.error(`Recusa avisada pelo Asaas não registrada: ${err}`);
    }
  }

  private async reagirARecusa(quem: IdentidadeEmCodigo): Promise<void> {
    const limites = lerLimites();
    const recusas = {
      method: 'cartao',
      outcome: 'recusada',
      createdAt: { gte: new Date(Date.now() - limites.janelaMin * MINUTO) },
    };
    const conta = (onde: Prisma.CheckoutAttemptWhereInput[]) =>
      onde.length
        ? this.prisma.checkoutAttempt.count({ where: { ...recusas, OR: onde } })
        : Promise.resolve(0);

    const [daPessoa, daConexao, daLoja] = await Promise.all([
      conta(daMesmaPessoa(quem)),
      conta(daMesmaConexao(quem)),
      this.prisma.checkoutAttempt.count({ where: recusas }),
    ]);

    const bloquear = [
      ...(daPessoa >= limites.recusasPorPessoa ? chavesDeBloqueio({ ...quem, ipHash: null }) : []),
      ...(daConexao >= limites.recusasPorConexao
        ? chavesDeBloqueio({
            emailHash: null,
            documentHash: null,
            ipHash: quem.ipHash,
          })
        : []),
    ];
    const ate = new Date(Date.now() + limites.bloqueioMin * MINUTO);
    for (const key of bloquear) {
      await this.prisma.checkoutLock.upsert({
        where: { key },
        create: { key, kind: 'bloqueio', expiresAt: ate },
        update: { expiresAt: ate },
      });
    }

    if (daLoja >= limites.recusasParaAlerta || bloquear.length > 0) {
      await this.alertar('recusas', 'Várias recusas de cartão no site', [
        `Foram ${daLoja} pagamento(s) recusado(s) no cartão nos últimos ${limites.janelaMin} minutos.`,
        'Pode ser alguém testando cartões. A loja limita as tentativas, pausa o cartão de quem ' +
          'repete recusas e separa para revisão as compras suspeitas.',
        'Antes de postar, abra Pedidos e veja os que estão em "Revisar". Se precisar devolver um ' +
          'valor, use "Estornar e cancelar" no próprio pedido: nunca devolva por Pix.',
      ]);
    }
  }

  /** Avisa a equipe, uma vez por intervalo. Nunca lança. */
  async alertar(assunto: string, titulo: string, linhas: string[]): Promise<void> {
    try {
      if (!(await this.travar(`alerta:${assunto}`, 'alerta', lerLimites().intervaloDoAlertaMin)))
        return;
      await this.emailService.sendMoneyAlert({ titulo, linhas });
    } catch (err) {
      this.logger.error(`Alerta "${titulo}" não saiu: ${err}`);
    }
  }

  /**
   * Pega a trava se ninguém a tiver. Duas instâncias ao mesmo tempo: o índice
   * único, ou o `updateMany` condicional, deixa uma só ganhar.
   */
  private async travar(key: string, kind: string, minutos: number): Promise<boolean> {
    const agora = new Date();
    const expiresAt = new Date(agora.getTime() + minutos * MINUTO);
    const { count } = await this.prisma.checkoutLock.updateMany({
      where: { key, expiresAt: { lte: agora } },
      data: { expiresAt },
    });
    if (count > 0) return true;
    const criada = await this.prisma.checkoutLock.createMany({
      data: [{ key, kind, expiresAt }],
      skipDuplicates: true,
    });
    return criada.count > 0;
  }

  /** Para o painel: o que está ligado e o que aconteceu há pouco. */
  async situacao() {
    const limites = lerLimites();
    const desde = new Date(Date.now() - 24 * 60 * MINUTO);
    const naJanela = new Date(Date.now() - limites.janelaMin * MINUTO);
    const [recusas24h, bloqueios, barradas] = await Promise.all([
      this.prisma.checkoutAttempt.count({
        where: {
          method: 'cartao',
          outcome: 'recusada',
          createdAt: { gte: desde },
        },
      }),
      this.prisma.checkoutLock.count({
        where: { kind: 'bloqueio', expiresAt: { gt: new Date() } },
      }),
      // Parada só pela contagem, sem bloqueio: também espera por quem libere.
      this.prisma.checkoutAttempt.count({
        where: { method: 'cartao', outcome: 'bloqueada', createdAt: { gte: naJanela } },
      }),
    ]);
    return {
      captcha: this.turnstile.chaveDoSite() !== null,
      tresDS: tresDSLigado(),
      alertaPorEmail:
        this.emailService.isConfigured() && Boolean(process.env.EMAIL_COPIA_PEDIDO?.trim()),
      recusas24h,
      bloqueiosAtivos: bloqueios || barradas,
      janelaMin: limites.janelaMin,
    };
  }

  /**
   * Solta todos os bloqueios de uma vez. São guardados em código, então o painel
   * não tem como dizer qual é de quem — e a cliente barrada por engano está no
   * WhatsApp esperando. As tentativas recentes também são perdoadas, senão o
   * limite barraria a próxima.
   */
  async liberarBloqueios(): Promise<{ liberados: number }> {
    const desde = new Date(Date.now() - lerLimites().janelaMin * MINUTO);
    const [travas] = await this.prisma.$transaction([
      this.prisma.checkoutLock.deleteMany({ where: { kind: 'bloqueio' } }),
      this.prisma.checkoutAttempt.updateMany({
        where: {
          createdAt: { gte: desde },
          outcome: { in: ['iniciada', 'pendente', 'recusada'] },
        },
        data: { outcome: 'liberada' },
      }),
    ]);
    return { liberados: travas.count };
  }
}

export function tresDSLigado(): boolean {
  return /^(1|on|true|sim)$/i.test(process.env.ASAAS_3DS?.trim() ?? '');
}

function chavesDeBloqueio(quem: IdentidadeEmCodigo): string[] {
  return [
    quem.emailHash && `email:${quem.emailHash}`,
    quem.documentHash && `documento:${quem.documentHash}`,
    quem.ipHash && `conexao:${quem.ipHash}`,
  ].filter((chave): chave is string => Boolean(chave));
}

function daMesmaPessoa(quem: IdentidadeEmCodigo): Prisma.CheckoutAttemptWhereInput[] {
  return [
    ...(quem.emailHash ? [{ emailHash: quem.emailHash }] : []),
    ...(quem.documentHash ? [{ documentHash: quem.documentHash }] : []),
  ];
}

function daMesmaConexao(quem: IdentidadeEmCodigo): Prisma.CheckoutAttemptWhereInput[] {
  return quem.ipHash ? [{ ipHash: quem.ipHash }] : [];
}
