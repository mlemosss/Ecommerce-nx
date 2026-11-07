'use client';

import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { TopBar } from '../../../components/top-bar';
import { api, ApiError } from '../../../lib/api';
import { formatDate, formatPrice } from '../../../lib/format';
import type { Sale } from '../../../lib/types';
import { nomeDaVenda } from '../../../lib/vendas-rapidas';

const STATUS_LABEL: Record<Sale['status'], string> = {
  concluida: 'Concluída',
  conta_aberta: 'Em aberto',
  aguardando_pagamento: 'Aguardando pagamento',
  cancelada: 'Cancelada',
};

export function SalesHistoryClient() {
  const searchParams = useSearchParams();
  const onlyThisMonth = searchParams.get('periodo') === 'mes';

  const [sales, setSales] = useState<Sale[] | null>(null);
  const [cancelando, setCancelando] = useState<string | null>(null);
  const [erro, setErro] = useState('');

  function carregar() {
    api.get<Sale[]>('/sales').then(setSales);
  }

  useEffect(carregar, []);

  async function cancelar(sale: Sale) {
    // Cobranca do Asaas nao se desfaz daqui (nao ha DELETE no AsaasService): avisar
    // o que a lojista precisa fazer se a cliente ainda pagar o link.
    const aviso =
      sale.status === 'aguardando_pagamento'
        ? 'Cancelar esta venda? O link de pagamento continua existindo no Asaas: se a cliente pagar depois, o dinheiro entra sem venda e você precisa devolver pelo painel do Asaas.'
        : 'Cancelar esta venda? As peças voltam para o estoque.';
    if (!window.confirm(aviso)) return;

    setCancelando(sale.id);
    setErro('');
    try {
      await api.patch(`/sales/${sale.id}/status`, { status: 'cancelada' });
      carregar();
    } catch (e) {
      setErro(e instanceof ApiError ? e.message : 'Não foi possível cancelar a venda.');
    } finally {
      setCancelando(null);
    }
  }

  const filtered = useMemo(() => {
    if (!sales) return [];
    if (!onlyThisMonth) return sales;
    const now = new Date();
    return sales.filter((s) => {
      const d = new Date(s.createdAt);
      return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth();
    });
  }, [sales, onlyThisMonth]);

  // So o que e dinheiro: venda cancelada ou ainda aguardando o link nao entra no total.
  const total = filtered
    .filter((s) => s.status === 'concluida' || s.status === 'conta_aberta')
    .reduce((sum, s) => sum + s.total, 0);

  return (
    <div>
      <TopBar title={onlyThisMonth ? 'Vendas do mês' : 'Histórico de vendas'} />
      <div className="px-4 pt-4">
        <div className="card flex items-center justify-between">
          <span className="text-sm text-black/60">Total no período</span>
          <span className="text-lg font-bold">{formatPrice(total)}</span>
        </div>

        {erro && <p className="mt-3 rounded-2xl bg-red-50 px-4 py-2 text-sm text-red-600">{erro}</p>}

        {sales === null && <p className="mt-8 text-center text-sm text-black/50">Carregando...</p>}

        <div className="mt-4 space-y-2">
          {filtered.map((sale) => (
            <div key={sale.id} className="card !p-3">
              <div className="flex items-center justify-between">
                <p className="text-sm font-semibold">
                  {nomeDaVenda(sale, 'Consumidor não identificado')}
                </p>
                <span
                  className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
                    sale.status === 'concluida'
                      ? 'bg-emerald-100 text-emerald-700'
                      : sale.status === 'cancelada'
                        ? 'bg-black/10 text-black/50'
                        : 'bg-amber-100 text-amber-700'
                  }`}
                >
                  {STATUS_LABEL[sale.status]}
                </span>
              </div>
              <p className="mt-1 text-xs text-black/50">
                {formatDate(sale.createdAt)} · {sale.paymentMethod}
                {sale.installments > 1 && ` · ${sale.installments}x`}
              </p>
              <div className="mt-2 flex items-center justify-between">
                <span className="text-xs text-black/50">
                  {sale.items.map((i) => i.productVariant.product.name).join(', ')}
                </span>
                <span className="font-semibold">{formatPrice(sale.total)}</span>
              </div>
              {sale.status !== 'cancelada' && (
                <button
                  type="button"
                  onClick={() => cancelar(sale)}
                  disabled={cancelando === sale.id}
                  className="btn-secondary mt-2 w-full !py-1.5 text-xs"
                >
                  {cancelando === sale.id ? 'Cancelando...' : 'Cancelar venda'}
                </button>
              )}
            </div>
          ))}
          {sales && filtered.length === 0 && (
            <p className="mt-8 text-center text-sm text-black/50">Nenhuma venda no período.</p>
          )}
        </div>
      </div>
    </div>
  );
}
