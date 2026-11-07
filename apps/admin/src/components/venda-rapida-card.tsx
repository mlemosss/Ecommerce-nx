'use client';

import { useState } from 'react';
import { formatDate, formatPrice } from '../lib/format';
import { nomeDaVenda, PAGAMENTO_DA_VENDA, ROTULO_DA_VENDA } from '../lib/vendas-rapidas';
import type { Sale } from '../lib/types';

/**
 * Venda rapida na lista de Pedidos: SO LEITURA, de proposito.
 *
 * Nao tem endereco, etiqueta, rastreio, estorno nem folha de separacao: os
 * ajudantes da tela de pedidos produzem "CPF: undefined" e links de WhatsApp
 * sem numero quando faltam esses campos, e o botao de estornar sempre falha
 * (nao ha cobranca online). Cancelar ou quitar fica em Vendas > Historico e
 * Contas.
 */
export function VendaRapidaCard({
  sale,
  expanded,
  onToggle,
}: {
  sale: Sale;
  expanded: boolean;
  onToggle: () => void;
}) {
  const [copiado, setCopiado] = useState<boolean | null>(null);
  const rotulo = ROTULO_DA_VENDA[sale.status];

  async function copiar(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      setCopiado(true);
      setTimeout(() => setCopiado(null), 2500);
    } catch {
      setCopiado(false);
    }
  }

  return (
    <div className="card !p-3">
      <button
        type="button"
        onClick={onToggle}
        className="flex w-full items-center justify-between text-left"
      >
        <div>
          <p className="flex flex-wrap items-center gap-2 text-sm font-bold">
            {nomeDaVenda(sale)}
            <span className="rounded bg-ink px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white">
              Venda rápida
            </span>
          </p>
          <p className="text-xs text-black/50">
            {formatDate(sale.createdAt)} · {PAGAMENTO_DA_VENDA[sale.paymentMethod]}
            {sale.installments > 1 && ` · ${sale.installments}x`}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-sm font-semibold">{formatPrice(sale.total)}</span>
          <span className={`rounded-full px-3 py-1 text-xs font-semibold ${rotulo.style}`}>
            {rotulo.label}
          </span>
        </div>
      </button>

      {expanded && (
        <div className="mt-3 space-y-3 border-t border-black/10 pt-3 text-sm">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-black/50">Itens</p>
            <ul className="mt-1 space-y-1">
              {sale.items.map((item) => (
                <li key={item.id} className="flex justify-between gap-2">
                  <span>
                    {item.quantity}x {item.productVariant.product.name} ({item.productVariant.color}/
                    {item.productVariant.size})
                  </span>
                  <span className="shrink-0 font-medium">
                    {formatPrice(item.unitPrice * item.quantity)}
                  </span>
                </li>
              ))}
            </ul>
          </div>

          {sale.asaasInvoiceUrl && (
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-black/50">
                Link de pagamento (cartão)
              </p>
              <div className="mt-1 flex gap-2">
                <a
                  href={sale.asaasInvoiceUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="btn-secondary !py-1.5 text-xs"
                >
                  Abrir link
                </a>
                <button
                  type="button"
                  onClick={() => copiar(sale.asaasInvoiceUrl as string)}
                  className="btn-secondary !py-1.5 text-xs"
                >
                  {copiado ? 'Copiado' : 'Copiar link'}
                </button>
              </div>
              {copiado === false && (
                <p className="mt-1 text-xs text-red-600">
                  Não consegui copiar sozinho. Use “Abrir link” e copie o endereço de lá.
                </p>
              )}
              {sale.status === 'aguardando_pagamento' && (
                <p className="mt-2 text-xs text-black/50">
                  A peça só sai do estoque quando o pagamento no cartão for aprovado.
                </p>
              )}
            </div>
          )}

          <p className="text-xs text-black/50">
            Venda feita pela venda rápida. Para cancelar, use Vendas &gt; Histórico; para quitar
            fiado, use Contas.
          </p>
        </div>
      )}
    </div>
  );
}
