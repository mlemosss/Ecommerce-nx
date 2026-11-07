import { BadRequestException } from '@nestjs/common';

export const SALE_STATUSES = [
  'concluida',
  'conta_aberta',
  'aguardando_pagamento',
  'cancelada',
] as const;
export type SaleStatus = (typeof SALE_STATUSES)[number];

/**
 * A peca ja saiu da loja: o estoque esta debitado.
 *
 * `conta_aberta` entra de proposito. No fiado a cliente levou a peca sem pagar;
 * nao debitar faria a vitrine anunciar o que nao existe mais. Ja a venda com
 * link (`aguardando_pagamento`) nao segura nada: enquanto o pagamento nao cai,
 * a peca continua disponivel para outra pessoa.
 */
const HOLDS_STOCK = new Set<string>(['concluida', 'conta_aberta']);

export function saleHoldsStock(status: string): boolean {
  return HOLDS_STOCK.has(status);
}

export type StockMove = 'debitar' | 'devolver' | null;

/** Movimenta estoque so quando a venda passa de um lado para o outro. */
export function stockMoveFor(from: string, to: string): StockMove {
  const before = saleHoldsStock(from);
  const after = saleHoldsStock(to);
  if (!before && after) return 'debitar';
  if (before && !after) return 'devolver';
  return null;
}

/**
 * `externalReference` das cobrancas de venda. Pedidos mandam o id cru; o
 * prefixo evita depender de um cuid de Order e um de Sale nunca colidirem.
 */
export const SALE_REFERENCE_PREFIX = 'sale:';

export function saleReference(id: string): string {
  return `${SALE_REFERENCE_PREFIX}${id}`;
}

export function saleIdFromReference(reference?: string | null): string | null {
  if (!reference?.startsWith(SALE_REFERENCE_PREFIX)) return null;
  return reference.slice(SALE_REFERENCE_PREFIX.length) || null;
}

/** `?status=a,b` da listagem: ignora o que nao for status de venda. */
export function parseSaleStatuses(raw?: string): SaleStatus[] {
  if (!raw) return [];
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter((s): s is SaleStatus => (SALE_STATUSES as readonly string[]).includes(s));
}

export interface SaleRequestFields {
  customerId?: string;
  customerName?: string;
  customerDocument?: string;
  paymentMethod: string;
  status?: string;
  paymentLink?: boolean;
}

export interface ValidatedSaleRequest {
  link: boolean;
  customerName: string | null;
  documentDigits: string | null;
  status: SaleStatus;
}

/**
 * Regras do pedido de venda que dependem de mais de um campo.
 *
 * Ficam aqui e nao no DTO porque sao condicionais a `paymentLink`, e
 * class-validator fica ilegivel para isso. Cada mensagem diz o que a lojista
 * precisa fazer, nao so o que esta errado.
 */
export function validateSaleRequest(dto: SaleRequestFields): ValidatedSaleRequest {
  const customerName = dto.customerName?.trim() || null;

  if (dto.paymentLink === true) {
    if (dto.paymentMethod !== 'cartao') {
      throw new BadRequestException(
        'O link de pagamento é só para cartão. Escolha "Cartão" como forma de pagamento.'
      );
    }
    if (dto.status === 'conta_aberta') {
      throw new BadRequestException(
        'Link de pagamento e conta em aberto não combinam: escolha um dos dois.'
      );
    }
    if (!customerName) {
      throw new BadRequestException('Informe o nome da cliente para gerar o link de pagamento.');
    }
    const digits = (dto.customerDocument ?? '').replace(/\D/g, '');
    if (digits.length !== 11 && digits.length !== 14) {
      throw new BadRequestException(
        'Informe o CPF da cliente (11 números). O Asaas não cria cobrança sem CPF.'
      );
    }
    return { link: true, customerName, documentDigits: digits, status: 'aguardando_pagamento' };
  }

  const status = (dto.status ?? 'concluida') as SaleStatus;
  if (status === 'conta_aberta' && !dto.customerId) {
    throw new BadRequestException('Selecione um cliente para deixar a conta em aberto.');
  }
  return { link: false, customerName, documentDigits: null, status };
}
