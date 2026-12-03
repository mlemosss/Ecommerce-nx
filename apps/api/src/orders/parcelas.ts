import { BadRequestException } from '@nestjs/common';

/** O mesmo padrão de `Settings.maxInstallments` no schema. */
const TETO_DE_FABRICA = 3;

/**
 * Quantas parcelas pedir ao Asaas.
 *
 * O teto é o `maxInstallments` das Configurações — o mesmo número que a loja
 * anuncia ("cartão 3x") e que o checkout oferece. Sem esta conferência, o DTO
 * aceitava qualquer número e um POST /orders feito à mão parcelava em 12x.
 */
export function resolverParcelas(
  pedidas: number | undefined,
  formaDePagamento: string,
  maxInstallments: number | undefined
): number {
  if (formaDePagamento !== 'cartao' || pedidas === undefined) return 1;

  if (!Number.isInteger(pedidas) || pedidas < 1) {
    throw new BadRequestException('Número de parcelas inválido.');
  }

  const teto = maxInstallments && maxInstallments >= 1 ? maxInstallments : TETO_DE_FABRICA;
  if (pedidas > teto) {
    throw new BadRequestException(`O parcelamento vai até ${teto}x.`);
  }
  return pedidas;
}
