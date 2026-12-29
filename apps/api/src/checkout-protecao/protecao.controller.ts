import { Controller, Get, Post } from '@nestjs/common';
import { Public } from '../auth/public.decorator';
import { ProtecaoDoCheckout, tresDSLigado } from './protecao.service';
import { TurnstileService } from './turnstile.service';

@Controller('checkout')
export class ProtecaoController {
  constructor(
    private readonly protecao: ProtecaoDoCheckout,
    private readonly turnstile: TurnstileService
  ) {}

  /**
   * O que a página do checkout precisa mostrar. Pública, e só com o que já é
   * público: a chave do site do Turnstile aparece no HTML de quem a usa.
   */
  @Public()
  @Get('config')
  config() {
    return {
      captchaSiteKey: this.turnstile.chaveDoSite(),
      tresDS: tresDSLigado(),
    };
  }

  @Get('protecao')
  situacao() {
    return this.protecao.situacao();
  }

  @Post('protecao/liberar')
  liberar() {
    return this.protecao.liberarBloqueios();
  }
}
