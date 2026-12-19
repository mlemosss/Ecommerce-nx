import { Body, Controller, Get, Post, Query, UseGuards } from '@nestjs/common';
import { Public } from '../auth/public.decorator';
import { LimitePorIp } from '../common/limite-por-ip.guard';
import { MetricsService } from './metrics.service';
import { RegistrarGastoDto, RegistrarLoteDto, RegistrarVisitaDto } from './dto/metrics.dto';

@Controller('metrics')
export class MetricsController {
  constructor(private readonly metrics: MetricsService) {}

  /**
   * Uma visita a mais. Público, porque quem visita a loja não tem login.
   *
   * Responde sempre `{ ok: true }`, mesmo quando não gravou. O navegador não
   * tem o que fazer com um erro daqui, e uma tela de loja que reclama porque o
   * contador falhou é pior do que um número um pouco baixo.
   */
  /**
   * O limite mais largo de todos, e por um motivo: esta rota é chamada a cada
   * página que a cliente abre. Quem navega rápido pelo catálogo faz dezenas de
   * chamadas em poucos minutos, e apertar aqui estragaria justamente a métrica
   * que se quer proteger — a visitante mais interessada é a que mais dispara.
   *
   * O que 300 em dez minutos barra é o script que infla o contador. E inflar
   * esse contador não é vandalismo inofensivo: é o número que a lojista olha
   * para decidir quanto colocar em anúncio.
   */
  @Public()
  @UseGuards(
    LimitePorIp({
      max: 300,
      janelaMs: 10 * 60 * 1000,
      mensagem: 'Muitas requisições. Tente novamente em {minutos} minuto(s).',
    })
  )
  @Post('view')
  registrar(@Body() dto: RegistrarVisitaDto) {
    return this.metrics.registrar(dto.rota, dto.novaSessao === true, dto.canal);
  }

  /** Lança o gasto de um dia num canal. Só o painel autenticado chega aqui. */
  @Post('gasto')
  registrarGasto(@Body() dto: RegistrarGastoDto) {
    return this.metrics.registrarGasto(dto.dia, dto.canal, dto.valor);
  }

  /** Lote de malas de provas (quantas saíram e o frete por mala). Só o painel autenticado. */
  @Post('malas')
  registrarLote(@Body() dto: RegistrarLoteDto) {
    return this.metrics.registrarLote(dto.campanha, dto.malas, dto.custoPorMala);
  }

  /** O que já foi lançado, para a tela conferir e corrigir. */
  @Get('gastos')
  gastos(@Query('de') de?: string, @Query('ate') ate?: string) {
    const valida = (v?: string) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
    const inicio = valida(de);
    const fim = valida(ate);
    if (!inicio || !fim) return [];
    return this.metrics.gastos(inicio, fim);
  }

  /**
   * Resumo para o painel. Protegido pelo guard global.
   *
   * Aceita `dias` (janela contando de hoje para trás) ou o par `de`/`ate` em
   * formato ISO. `de` sozinho é um dia só — que é o recorte de quem quer saber
   * como foi ontem, ou o dia em que a campanha entrou no ar.
   */
  @Get('resumo')
  resumo(@Query('dias') dias?: string, @Query('de') de?: string, @Query('ate') ate?: string) {
    // Formato conferido aqui: data inválida viraria `Invalid Date` e a consulta
    // devolveria tudo, ou nada, sem ninguém entender por quê.
    const dataValida = (v?: string) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined);
    const janela = Number(dias);

    return this.metrics.resumo({
      de: dataValida(de),
      ate: dataValida(ate),
      dias: Number.isFinite(janela) && janela > 0 ? Math.min(janela, 365) : undefined,
    });
  }
}
