import { Body, Controller, Get, Post, UseGuards } from '@nestjs/common';
import { Public } from '../auth/public.decorator';
import { LimitePorIp } from '../common/limite-por-ip.guard';
import { DescadastroDto, InscreverNaNewsletterDto } from './dto/newsletter.dto';
import { NewsletterService } from './newsletter.service';

@Controller('newsletter')
export class NewsletterController {
  constructor(private readonly newsletter: NewsletterService) {}

  /**
   * Público, e apertado como o avise-me: esta rota manda e-mail com o domínio
   * da loja, e um script cadastrando mil endereços queimaria a reputação de
   * envio — e aí o "pagamento aprovado" da cliente de verdade cai em spam.
   */
  @Public()
  @UseGuards(
    LimitePorIp({
      max: 5,
      janelaMs: 10 * 60 * 1000,
      mensagem: 'Muitos cadastros seguidos. Espere {minutos} minuto(s) e tente de novo.',
    })
  )
  @Post()
  inscrever(@Body() dto: InscreverNaNewsletterDto) {
    return this.newsletter.subscribe(dto.email, 'home');
  }

  /** A home só promete desconto se o cupom existir de verdade. */
  @Public()
  @Get('oferta')
  async oferta() {
    const cupom = await this.newsletter.cupomDeBoasVindas();
    return { percent: cupom?.percent ?? 0 };
  }

  @Public()
  @UseGuards(
    LimitePorIp({
      max: 20,
      janelaMs: 10 * 60 * 1000,
      mensagem: 'Muitas tentativas. Espere {minutos} minuto(s).',
    })
  )
  @Post('descadastro')
  descadastrar(@Body() dto: DescadastroDto) {
    return this.newsletter.unsubscribe(dto.token);
  }

  /** Lista nominal. Admin — é dado pessoal. */
  @Get()
  painel() {
    return this.newsletter.painel();
  }

  @Get('exportar')
  exportar() {
    return this.newsletter.exportarCsv();
  }
}
