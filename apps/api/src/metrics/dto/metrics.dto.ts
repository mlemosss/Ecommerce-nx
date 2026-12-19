import {
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

/**
 * O que a loja manda a cada página aberta.
 *
 * Só o caminho. Não há campo para id, sessão, referência nem qualquer coisa que
 * ligue a visita a uma pessoa — o que não existe no contrato não vaza depois.
 */
/** Onde a lojista gasta. Fechado: rótulo livre viraria relatório em pedaços. */
export const CANAIS_COM_GASTO = ['Meta Ads', 'Google Ads'] as const;

/** O gasto de um dia num canal. Regravar o mesmo dia substitui o valor. */
export class RegistrarGastoDto {
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'Data no formato AAAA-MM-DD.' })
  dia!: string;

  @IsIn(CANAIS_COM_GASTO)
  canal!: string;

  @IsNumber()
  @Min(0)
  valor!: number;
}

/** Um lote de malas: quantas saíram e o frete de cada uma. Regravar substitui. */
export class RegistrarLoteDto {
  /** A `utm_campaign` do QR daquele lote. Minúscula, número e hífen. */
  @Matches(/^[a-z0-9-]{1,60}$/, { message: 'Campanha: só minúsculas, números e hífen (ex.: mala-2026-12).' })
  campanha!: string;

  // Teto generoso para uma loja pequena: o que ele barra é o zero a mais
  // digitado por engano, que faria cada mala parecer render dez vezes menos.
  @IsInt()
  @Min(0)
  @Max(10000)
  malas!: number;

  // Dinheiro é Float no schema (como o gasto em anúncio); duas casas porque
  // é real e centavo, e o teto pega o valor colado no campo errado.
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(10000)
  custoPorMala!: number;
}

export class RegistrarVisitaDto {
  @IsString()
  @MaxLength(200)
  rota!: string;

  /** Primeira página desta aba: é o que aproxima "quantas pessoas". */
  @IsOptional()
  @IsBoolean()
  novaSessao?: boolean;

  /**
   * De onde a pessoa veio, já classificado pelo navegador.
   *
   * Só o rótulo do canal — "Meta Ads", "Instagram", "Direto". Nada que ligue a
   * visita a uma pessoa continua valendo aqui.
   */
  @IsOptional()
  @IsString()
  @MaxLength(40)
  canal?: string;
}
