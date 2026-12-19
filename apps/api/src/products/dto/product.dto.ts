import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

export class VariantDto {
  @IsString()
  color!: string;

  @IsString()
  size!: string;

  @IsNumber()
  @Min(0)
  stock!: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  price?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  costPrice?: number;
}

export class CreateProductDto {
  @IsString()
  name!: string;

  /** Código da etiqueta. Vazio apaga. A forma final é decidida por `parseProductCode`. */
  @IsOptional()
  @IsString()
  @MaxLength(40)
  code?: string;

  @IsString()
  category!: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsNumber()
  @Min(0)
  costPrice!: number;

  @IsNumber()
  @Min(0)
  price!: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  compareAtPrice?: number;

  @IsOptional()
  @IsBoolean()
  active?: boolean;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  images?: string[];

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => VariantDto)
  variants!: VariantDto[];
}

export class UpdateProductDto {
  @IsOptional()
  @IsString()
  name?: string;

  /** Código da etiqueta. Vazio apaga. A forma final é decidida por `parseProductCode`. */
  @IsOptional()
  @IsString()
  @MaxLength(40)
  code?: string;

  @IsOptional()
  @IsString()
  category?: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsNumber()
  @Min(0)
  costPrice?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  price?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  compareAtPrice?: number;

  @IsOptional()
  @IsBoolean()
  active?: boolean;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  images?: string[];

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => VariantDto)
  variants?: VariantDto[];
}

export class SetSaleDto {
  /** Preço promocional. `null` tira a peça da promoção. */
  @IsOptional()
  @IsNumber()
  @Min(0.01)
  salePrice?: number | null;
}

export class UpdateStockDto {
  @IsInt()
  @Min(0)
  stock!: number;

  /**
   * O saldo que a lojista via na tela ao digitar. O servidor só grava se o
   * banco ainda estiver nele (ver `updateVariantStock`). Opcional para o admin
   * antigo continuar funcionando durante o deploy. Pode ser negativo: venda
   * acima do estoque deixa saldo negativo de propósito.
   */
  @IsOptional()
  @IsInt()
  expectedStock?: number;
}

export class ReplaceCatalogVariantDto {
  @IsString()
  color!: string;

  @IsString()
  size!: string;

  @IsNumber()
  @Min(0)
  stock!: number;

  @IsNumber()
  @Min(0)
  price!: number;

  @IsNumber()
  @Min(0)
  costPrice!: number;
}

export class ReplaceCatalogProductDto {
  @IsString()
  name!: string;

  @IsString()
  category!: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ReplaceCatalogVariantDto)
  variants!: ReplaceCatalogVariantDto[];
}

export class ReplaceCatalogDto {
  @IsBoolean()
  confirmDeleteAll!: boolean;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ReplaceCatalogProductDto)
  products!: ReplaceCatalogProductDto[];
}
