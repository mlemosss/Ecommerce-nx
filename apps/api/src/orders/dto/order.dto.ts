import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEmail,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  Matches,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

export class CreateOrderItemDto {
  @IsString()
  productId!: string;

  @IsString()
  productName!: string;

  @IsString()
  size!: string;

  @IsString()
  color!: string;

  @IsNumber()
  @Min(1)
  quantity!: number;

  @IsNumber()
  @Min(0)
  unitPrice!: number;
}

/**
 * Dados do cartão no checkout transparente.
 *
 * Trafegam por HTTPS, são repassados ao Asaas na mesma requisição e **nunca são
 * gravados nem registrados em log**. Nenhum campo daqui vai para o banco.
 */
export class CreditCardDto {
  @IsString()
  holderName!: string;

  @IsString()
  number!: string;

  @IsString()
  expiryMonth!: string;

  @IsString()
  expiryYear!: string;

  @IsString()
  ccv!: string;
}

/**
 * O aparelho de quem compra, exigido pelo Asaas para pedir a confirmação do
 * banco (3D Secure). Repassado e nunca gravado.
 */
export class DeviceInfoDto {
  @IsInt()
  @Min(1)
  @Max(64)
  colorDepth!: number;

  @IsInt()
  @Min(1)
  @Max(20000)
  screenHeight!: number;

  @IsInt()
  @Min(1)
  @Max(20000)
  screenWidth!: number;

  /** Horas inteiras com sinal. O Asaas recusa fração, e arredondar mentiria. */
  @IsInt()
  @Min(-12)
  @Max(14)
  timeZoneOffset!: number;

  @IsString()
  @MaxLength(35)
  language!: string;

  @IsString()
  @MaxLength(500)
  userAgent!: string;
}

export class CreateOrderDto {
  /** Prova de que passou pela verificação anti-robô. Vale uma vez, por 5 minutos. */
  @IsOptional()
  @IsString()
  @MaxLength(2048)
  captchaToken?: string;

  @IsOptional()
  @ValidateNested()
  @Type(() => DeviceInfoDto)
  deviceInfo?: DeviceInfoDto;

  /** A compra deste navegador que ficou esperando o banco, e que esta substitui. */
  @IsOptional()
  @IsString()
  @MaxLength(64)
  pedidoNoBanco?: string;

  /** Identifica a compra no navegador: reenviar a mesma chave não cobra de novo. */
  @IsOptional()
  @Matches(/^[A-Za-z0-9-]{16,64}$/)
  checkoutKey?: string;

  /** Retirada em maos, combinada depois da compra. Zera o frete no servidor. */
  @IsOptional()
  @IsBoolean()
  pickup?: boolean;

  /**
   * Identificadores de clique da Meta, lidos dos cookies pelo navegador.
   *
   * Vem no corpo porque a loja e a API estao em dominios diferentes: cookie
   * de primeira parte da loja nao viaja ate aqui sozinho.
   */
  @IsOptional()
  @IsString()
  metaFbp?: string;

  @IsOptional()
  @IsString()
  metaFbc?: string;

  @IsString()
  customerName!: string;

  /**
   * O e-mail é a chave que liga o pedido ao cadastro — e era validado só como
   * "alguma string". Endereço malformado vira cliente que nunca recebe nada:
   * nem confirmação, nem rastreio, nem segunda via do Pix.
   */
  @IsEmail({}, { message: 'Confira o e-mail.' })
  customerEmail!: string;

  @IsString()
  customerPhone!: string;

  @IsString()
  customerDocument!: string;

  @IsString()
  zipCode!: string;

  @IsString()
  city!: string;

  /** Opcionais porque pedido antigo nao tem, e nao ha o que preencher neles. */
  @IsOptional()
  @IsString()
  neighborhood?: string;

  /** Servico de frete escolhido, para a etiqueta sair pela mesma transportadora. */
  @IsOptional()
  @IsString()
  shippingServiceId?: string;

  /** O nome que a cliente viu — "Correios SEDEX", "Jadlog .Package". */
  @IsOptional()
  @IsString()
  shippingServiceName?: string;

  /**
   * A pessoa aceitou os cookies de medicao? Decide se o Purchase vai para a
   * Meta. Ausente conta como recusa: sem resposta explicita, nao ha evento.
   */
  @IsOptional()
  @IsBoolean()
  trackingConsent?: boolean;

  /**
   * De onde a venda veio. Tudo opcional: compra sem campanha atras e o caso
   * normal, e nao um erro.
   */
  @IsOptional()
  @IsString()
  @MaxLength(200)
  utmSource?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  utmMedium?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  utmCampaign?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  utmContent?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  utmTerm?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  gclid?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  referrer?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  landingPage?: string;

  @IsOptional()
  @IsString()
  state?: string;

  @IsString()
  street!: string;

  @IsString()
  number!: string;

  @IsOptional()
  @IsString()
  complement?: string;

  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => CreateOrderItemDto)
  items!: CreateOrderItemDto[];

  @IsNumber()
  @Min(0)
  subtotal!: number;

  @IsNumber()
  @Min(0)
  shipping!: number;

  @IsNumber()
  @Min(0)
  discount!: number;

  @IsOptional()
  @IsString()
  couponCode?: string;

  @IsNumber()
  @Min(0)
  total!: number;

  @IsIn(['pix', 'cartao', 'boleto'])
  paymentMethod!: 'pix' | 'cartao' | 'boleto';

  /** Só no cartão: quando vem, a cobrança é feita sem sair da loja. */
  @IsOptional()
  @ValidateNested()
  @Type(() => CreditCardDto)
  creditCard?: CreditCardDto;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  installmentCount?: number;
}

/**
 * Filtros opcionais do GET /orders. Sem nenhum parâmetro a rota devolve o mesmo
 * array de sempre, então as telas antigas continuam funcionando.
 */
export class FindOrdersQueryDto {
  @IsOptional()
  @IsIn(['aguardando_pagamento', 'pago', 'enviado', 'cancelado'])
  status?: 'aguardando_pagamento' | 'pago' | 'enviado' | 'cancelado';

  /** Busca por número do pedido, nome ou e-mail do cliente. */
  @IsOptional()
  @IsString()
  q?: string;

  /** Data inicial (YYYY-MM-DD ou ISO). */
  @IsOptional()
  @IsString()
  from?: string;

  /** Data final, inclusiva quando vier só a data (YYYY-MM-DD ou ISO). */
  @IsOptional()
  @IsString()
  to?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  limit?: number;

  /** Só os separados para revisão que ainda não foram liberados. */
  @IsOptional()
  @IsIn(['pendente'])
  revisao?: 'pendente';
}

export class UpdateOrderStatusDto {
  @IsIn(['aguardando_pagamento', 'pago', 'enviado', 'cancelado'])
  status!: 'aguardando_pagamento' | 'pago' | 'enviado' | 'cancelado';

  @IsOptional()
  @IsString()
  trackingCode?: string;
}
