import { IsArray, IsBoolean, IsInt, IsNumber, IsOptional, IsString, Matches, Max, Min, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';

export class ValuePropDto {
  @IsString()
  title!: string;

  @IsString()
  description!: string;
}

export class UpdateSettingsDto {
  @IsOptional()
  @IsString()
  storeName?: string;

  @IsOptional()
  @IsString()
  contactEmail?: string;

  @IsOptional()
  @IsString()
  contactWhatsapp?: string;

  @IsOptional()
  @IsNumber()
  @Min(0)
  shippingFee?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  freeShippingThreshold?: number;

  @IsOptional()
  @IsBoolean()
  pixEnabled?: boolean;

  @IsOptional()
  @IsBoolean()
  cardEnabled?: boolean;

  @IsOptional()
  @IsBoolean()
  boletoEnabled?: boolean;

  @IsOptional()
  @IsInt()
  @Min(1)
  maxInstallments?: number;

  @IsOptional()
  @IsString()
  instagramUrl?: string;

  @IsOptional()
  @IsString()
  facebookUrl?: string;

  @IsOptional()
  @IsString()
  heroTag?: string;

  @IsOptional()
  @IsString()
  heroTitleLine1?: string;

  @IsOptional()
  @IsString()
  heroTitleHighlight?: string;

  @IsOptional()
  @IsString()
  heroSubtitle?: string;

  @IsOptional()
  @IsString()
  heroPrimaryButtonLabel?: string;

  @IsOptional()
  @IsString()
  heroSecondaryButtonLabel?: string;

  @IsOptional()
  @IsString()
  newsletterTitle?: string;

  @IsOptional()
  @IsString()
  newsletterSubtitle?: string;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ValuePropDto)
  valueProps?: ValuePropDto[];

  /** Tag do Google Ads, no formato AW-0000000000. Vai em `<script>` inline. */
  @IsOptional()
  @IsString()
  @Matches(/^AW-\d{6,15}$/, { message: 'googleAdsId: formato AW-0000000000.' })
  googleAdsId?: string;

  /**
   * Codigo de verificacao do Search Console, colado pela lojista.
   *
   * Sai como `content` de uma `<meta>`, não dentro de script — o React já
   * escapa atributo. O formato aqui é para a lojista descobrir o erro de cola
   * na hora, e não semanas depois pelo Search Console que nunca verificou.
   */
  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{20,100}$/, {
    message: 'googleSiteVerification: cole só o valor do content, sem a tag <meta> inteira.',
  })
  googleSiteVerification?: string;

  /** Rótulo da ação de conversão de compra, do painel do Google Ads. */
  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{5,60}$/, {
    message: 'googleAdsConversionLabel: só o rótulo, sem o AW- nem a barra.',
  })
  googleAdsConversionLabel?: string;

  /** JSON: [{ minItems, percent }]. */
  @IsOptional()
  @IsString()
  progressiveDiscount?: string;

  /** JSON: [{ category, size, bust, waist, hip }]. */
  @IsOptional()
  @IsString()
  sizeGuide?: string;

  /** Cupom oferecido no e-mail de boleto vencido. Vazio = e-mail sem oferta. */
  @IsOptional()
  @IsString()
  winbackCouponCode?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100)
  winbackCouponPercent?: number;

  /** Cupom do e-mail de agradecimento de quem pediu aviso de reposição. */
  @IsOptional()
  @IsString()
  stockAlertCouponCode?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100)
  stockAlertCouponPercent?: number;

  /** Cupom do e-mail de boas-vindas da newsletter. Vazio = sem cupom e sem promessa na home. */
  @IsOptional()
  @IsString()
  welcomeCouponCode?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100)
  welcomeCouponPercent?: number;

  @IsOptional()
  @IsString()
  promoBannerText?: string;

  @IsOptional()
  @IsString()
  promoBannerEndsAt?: string;

  @IsOptional()
  @IsString()
  aboutHeadline?: string;

  @IsOptional()
  @IsString()
  aboutBody?: string;

  /** CEP de onde a loja despacha. Vazio = usa a env MELHOR_ENVIO_FROM_CEP. */
  @IsOptional()
  @IsString()
  shippingOriginZip?: string;

  /**
   * Endereco completo de quem posta. O CEP sozinho cota o frete; a etiqueta
   * exige rua, numero, bairro, cidade e UF do remetente.
   */
  @IsOptional()
  @IsString()
  shippingOriginStreet?: string;

  @IsOptional()
  @IsString()
  shippingOriginNumber?: string;

  @IsOptional()
  @IsString()
  shippingOriginComplement?: string;

  @IsOptional()
  @IsString()
  shippingOriginDistrict?: string;

  @IsOptional()
  @IsString()
  shippingOriginCity?: string;

  @IsOptional()
  @IsString()
  shippingOriginState?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  packageHeightCm?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  packageWidthCm?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  packageLengthCm?: number;

  /** Razão social e CNPJ do rodapé. Exigidos pelo CDC em loja virtual. */
  @IsOptional()
  @IsString()
  legalName?: string;

  @IsOptional()
  @IsString()
  cnpj?: string;

  /**
   * Mapa de cliques (Microsoft Clarity).
   *
   * Os quatro IDs de rastreio abaixo têm formato validado, e não é frescura de
   * digitação: cada um deles é colado DENTRO de um `<script>` inline, em toda
   * página da loja (`apps/storefront/src/components/analytics.tsx`). Um valor
   * com apóstrofo fecha a string e o que vem depois é JavaScript executando no
   * navegador de cada cliente, no mesmo domínio do checkout — com acesso ao
   * carrinho, ao token de sessão e ao formulário de pagamento.
   *
   * Exige login de admin para chegar aqui, então não é buraco aberto para a
   * internet. Mas "só o admin consegue" é a mesma garantia que protegia a senha
   * que vazou no repositório público: formato fechado custa uma linha e não
   * depende de ninguém continuar certo.
   *
   * O ponto de injeção também filtra, porque valor já gravado no banco nunca
   * passou por aqui.
   */
  @IsOptional()
  @IsString()
  @Matches(/^[a-z0-9]{1,20}$/, {
    message: 'clarityProjectId: só letras minúsculas e números (ex.: abc123def4).',
  })
  clarityProjectId?: string;

  /** Container do Google Tag Manager, no formato GTM-XXXXXXX. */
  @IsOptional()
  @IsString()
  @Matches(/^GTM-[A-Z0-9]{4,12}$/, {
    message: 'gtmId: formato GTM-XXXXXXX (maiúsculas e números).',
  })
  gtmId?: string;

  /** Pixel da Meta: só dígitos (15 ou 16, na prática). */
  @IsOptional()
  @IsString()
  @Matches(/^\d{10,20}$/, { message: 'metaPixelId: só os dígitos do pixel, sem espaços.' })
  metaPixelId?: string;

  @IsOptional()
  @IsString()
  emailFromName?: string;

  @IsOptional()
  @IsString()
  emailFromAddress?: string;
}
