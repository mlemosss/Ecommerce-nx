import { Body, Controller, Get, HttpCode, NotFoundException, Post, Query, Redirect, UseGuards } from '@nestjs/common';
import { Public } from '../auth/public.decorator';
import { LimitePorIp } from '../common/limite-por-ip.guard';
import { DescadastroDto, InscreverNaNewsletterDto } from './dto/newsletter.dto';
import { NewsletterService } from './newsletter.service';

const LOJA_PADRAO = 'https://www.noexcusenx.com.br';

/** O mesmo teto do DTO do descadastro: token de verdade tem 32 caracteres. */
function tokenDaUrl(t: string | undefined): string {
  const token = (t ?? '').trim();
  if (!token || token.length > 100) throw new NotFoundException('Link não encontrado');
  return token;
}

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

  /**
   * "Saiu sem querer? Voltar para a lista". Pelo token do link do e-mail: pelo
   * e-mail, qualquer um desfaria a saída de outra pessoa.
   */
  @Public()
  @UseGuards(
    LimitePorIp({
      max: 20,
      janelaMs: 10 * 60 * 1000,
      mensagem: 'Muitas tentativas. Espere {minutos} minuto(s).',
    })
  )
  @Post('voltar')
  @HttpCode(200)
  voltar(@Body() dto: DescadastroDto) {
    return this.newsletter.voltarPorToken(dto.token);
  }

  /**
   * Descadastro de um clique do cabeçalho List-Unsubscribe (RFC 8058): o
   * Gmail e o Yahoo mandam um POST para esta URL, sem abrir página nenhuma.
   */
  @Public()
  @UseGuards(
    LimitePorIp({
      max: 20,
      janelaMs: 10 * 60 * 1000,
      mensagem: 'Muitas tentativas. Espere {minutos} minuto(s).',
    })
  )
  @Post('descadastro/um-clique')
  @HttpCode(200)
  async umClique(@Query('t') t: string): Promise<{ ok: true }> {
    await this.newsletter.unsubscribe(tokenDaUrl(t));
    return { ok: true };
  }

  /**
   * Programa de e-mail que abre a URL do cabeçalho no navegador (GET) vai
   * para a página da loja, que pede o clique em "Sair da lista". GET não
   * descadastra: antivírus de e-mail abre links sozinho.
   */
  @Public()
  @Get('descadastro/um-clique')
  @Redirect()
  umCliqueNoNavegador(@Query('t') t: string): { url: string } {
    const loja = (process.env.STOREFRONT_URL || LOJA_PADRAO).replace(/\/+$/, '');
    return { url: `${loja}/descadastro?t=${encodeURIComponent(t ?? '')}` };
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
