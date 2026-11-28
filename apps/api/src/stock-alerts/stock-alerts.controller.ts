import { Body, Controller, Delete, Get, Param, Post, UseGuards } from '@nestjs/common';
import { Public } from '../auth/public.decorator';
import { LimitePorIp } from '../common/limite-por-ip.guard';
import { StockAlertsService } from './stock-alerts.service';
import { CreateStockAlertDto } from './dto/stock-alert.dto';

@Controller('stock-alerts')
export class StockAlertsController {
  constructor(private readonly stockAlerts: StockAlertsService) {}

  /**
   * Público: é a loja, a pessoa não tem conta. O único dado coletado é o
   * e-mail, para uma finalidade única e declarada na própria tela — avisar
   * sobre aquela peça.
   */
  /**
   * O limite aqui é o mais apertado das rotas públicas porque esta rota manda
   * E-MAIL, e o remetente é o domínio da loja. Um script pedindo aviso para mil
   * endereços não enche só uma tabela: queima a reputação de envio do domínio, e
   * aí o e-mail de "pagamento aprovado" para a cliente de verdade passa a cair
   * em spam. Esse estrago não se desfaz apagando linha do banco.
   */
  @Public()
  @UseGuards(
    LimitePorIp({
      max: 5,
      janelaMs: 10 * 60 * 1000,
      mensagem:
        'Você já pediu vários avisos agora. Espere {minutos} minuto(s) para pedir outro.',
    })
  )
  @Post()
  create(@Body() dto: CreateStockAlertDto) {
    return this.stockAlerts.create(dto);
  }

  /** Fila agregada por variação, para decidir reposição. Admin. */
  @Get('waitlist')
  waitlist() {
    return this.stockAlerts.waitlist();
  }

  /** Lista nominal: quem pediu, o quê e quando. Admin — é dado pessoal. */
  @Get()
  list() {
    return this.stockAlerts.listWithGaps();
  }

  /** Remove um pedido de aviso. Admin. */
  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.stockAlerts.remove(id);
  }
}
