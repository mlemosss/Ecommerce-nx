import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

export class SaleItemDto {
  @IsString()
  productVariantId!: string;

  @IsNumber()
  @Min(1)
  quantity!: number;
}

export class CreateSaleDto {
  @IsOptional()
  @IsString()
  customerId?: string;

  /** Nome livre: nao cria cadastro de cliente. */
  @IsOptional()
  @IsString()
  @MaxLength(120)
  customerName?: string;

  /** So com `paymentLink`: o Asaas exige CPF para criar a cobranca. */
  @IsOptional()
  @IsString()
  @MaxLength(20)
  customerDocument?: string;

  @IsIn(['pix', 'cartao', 'boleto', 'dinheiro'])
  paymentMethod!: 'pix' | 'cartao' | 'boleto' | 'dinheiro';

  @IsOptional()
  @IsIn(['concluida', 'conta_aberta'])
  status?: 'concluida' | 'conta_aberta';

  /** Gera link de cartao do Asaas em vez de fechar a venda como paga. */
  @IsOptional()
  @IsBoolean()
  paymentLink?: boolean;

  @IsOptional()
  @IsInt()
  @Min(1)
  installments?: number;

  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => SaleItemDto)
  items!: SaleItemDto[];
}

/**
 * `aguardando_pagamento` fica de fora de proposito: so o sistema cria esse
 * status (venda com link). Aceita-lo aqui deixaria uma venda ja debitada
 * "esperar pagamento" sem a peca voltar ao estoque.
 */
export class UpdateSaleStatusDto {
  @IsIn(['concluida', 'conta_aberta', 'cancelada'])
  status!: 'concluida' | 'conta_aberta' | 'cancelada';
}

export class FindSalesQueryDto {
  /** Lista separada por virgula: `concluida,conta_aberta`. */
  @IsOptional()
  @IsString()
  status?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  q?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(500)
  limit?: number;
}
