import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Public } from '../auth/public.decorator';
import { ipDoCliente } from '../common/ip-do-cliente';
import { LimitePorIp } from '../common/limite-por-ip.guard';
import { OrdersService } from './orders.service';
import { respostaPublicaDoPedido } from './resposta-publica';
import { CreateOrderDto, FindOrdersQueryDto, UpdateOrderStatusDto } from './dto/order.dto';

@Controller('orders')
export class OrdersController {
  constructor(private readonly ordersService: OrdersService) {}

  /**
   * O limite é folgado de propósito: cartão recusado faz a cliente tentar de
   * novo, e tentar de novo é o comportamento que a loja QUER. Quinze pedidos em
   * dez minutos do mesmo IP não é mais uma pessoa comprando.
   */
  @Public()
  @UseGuards(
    LimitePorIp({
      max: 15,
      janelaMs: 10 * 60 * 1000,
      mensagem:
        'Muitos pedidos deste dispositivo em pouco tempo. ' +
        'Tente novamente em {minutos} minuto(s) — ou fale com a gente no WhatsApp.',
    })
  )
  @Post()
  create(
    @Body() dto: CreateOrderDto,
    @Req() req: { headers: Record<string, string | string[] | undefined>; ip?: string }
  ) {
    // O Asaas exige o IP do comprador no cartão. Atrás da Vercel, o IP real
    // está no x-forwarded-for; req.ip seria o do proxy.
    return this.ordersService.create(dto, ipDoCliente(req)).then(respostaPublicaDoPedido);
  }

  @Get()
  findAll(@Query() query: FindOrdersQueryDto) {
    return this.ordersService.findAll(query);
  }

  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.ordersService.findOne(id);
  }

  /**
   * O pedido foi pago? Só isso, e nada mais.
   *
   * Público porque a tela de "pedido recebido" é aberta por quem acabou de
   * comprar, sem login — a loja aceita compra sem cadastro. O id é um cuid, tão
   * adivinhável quanto uma senha, e é ele que faz as vezes de credencial: a
   * mesma escolha do link de avaliação.
   *
   * Devolve dois booleanos: pago, e se a compra foi desfeita (o banco recusou a
   * confirmação do cartão) para a tela parar de esperar. Nome, valor, endereço e
   * itens ficam de fora: quem tem o link sabe se pagou, não consulta o pedido.
   */
  @Public()
  @Get(':id/pago')
  isPaid(@Param('id') id: string) {
    return this.ordersService.isPaid(id);
  }

  /**
   * Estorna e cancela. Devolve dinheiro de verdade — sem `@Public()`, cai no
   * guard global, so o painel autenticado chega aqui.
   */
  @Post(':id/estornar')
  refund(@Param('id') id: string) {
    return this.ordersService.refund(id);
  }

  /** A lojista conferiu um pedido separado para revisão e autoriza o envio. */
  @Post(':id/liberar')
  liberar(@Param('id') id: string) {
    return this.ordersService.liberarRevisao(id);
  }

  @Patch(':id/status')
  updateStatus(@Param('id') id: string, @Body() dto: UpdateOrderStatusDto) {
    return this.ordersService.updateStatus(id, dto);
  }

  /**
   * Link de avaliação do pedido. Cria o token na hora se o pedido for anterior
   * ao dia em que passamos a gerar um no checkout.
   */
  @Post(':id/review-token')
  ensureReviewToken(@Param('id') id: string) {
    return this.ordersService.ensureReviewToken(id);
  }

  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.ordersService.remove(id);
  }
}
