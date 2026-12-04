import { Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import { LimitePorIp } from '../common/limite-por-ip.guard';
import { Public } from '../auth/public.decorator';
import { AbandonedCartService } from './abandoned-cart.service';
import { TrackAbandonedCartDto } from './dto/abandoned-cart.dto';

@Controller('abandoned-cart')
export class AbandonedCartController {
  constructor(private readonly abandonedCartService: AbandonedCartService) {}

  /**
   * Público e manda e-mail para o endereço que vier no corpo: sem limite, um
   * script disparava lembretes para qualquer pessoa saindo do domínio da loja.
   * O checkout chama a cada pausa na digitação, então o teto é folgado.
   */
  @Public()
  @UseGuards(
    LimitePorIp({
      max: 30,
      janelaMs: 10 * 60 * 1000,
      mensagem: 'Muitas tentativas. Espere {minutos} minuto(s).',
    })
  )
  @Post()
  track(@Body() dto: TrackAbandonedCartDto) {
    return this.abandonedCartService.track(dto);
  }

  /** Carrinhos parados, para chamar no WhatsApp. So admin. */
  @Get()
  pendingRecovery() {
    return this.abandonedCartService.pendingRecovery();
  }

  /** Tira da lista sem ter comprado: ja foi conversado, nao insiste. */
  @Post(':id/dispensar')
  dismiss(@Param('id') id: string) {
    return this.abandonedCartService.dismiss(id);
  }

  /** Descadastro pelo link do e-mail. Público de propósito: exigir login para
   *  sair de uma lista é o oposto do que a LGPD espera. */
  @Public()
  @Post(':id/unsubscribe')
  unsubscribe(@Param('id') id: string) {
    return this.abandonedCartService.unsubscribe(id);
  }
}
