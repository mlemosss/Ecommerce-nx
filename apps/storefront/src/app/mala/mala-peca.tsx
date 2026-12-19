'use client';

import { useRef, useState } from 'react';
import type { Product } from '../../lib/types';
import { useCart } from '../../lib/cart-context';
import { formatPrice } from '../../lib/format';
import { getVariantPrice } from '../../lib/products';
import { trackAddToCart } from '../../lib/pixel';
import {
  availabilityOf,
  colorsForDisplay,
  defaultSelection,
  findVariant,
  sizesFor,
  stockOf,
} from '../../lib/availability';
import { rotuloDeEstoque } from '../../lib/mala-busca';
import type { EstoqueItem } from '../../lib/estoque-ao-vivo';
import { StockAlertForm } from '../../components/stock-alert-form';

/** Quantas peças iguais a loja deixa levar de uma vez (o mesmo de add-to-cart.tsx). */
const MAX_POR_PEDIDO = 10;

const FOCO = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink';

export function MalaPeca({
  produto,
  reconferir,
  confirmarEtiqueta = false,
}: {
  produto: Product;
  /** Lê o saldo no servidor agora; devolve null se a rede falhar. */
  reconferir: () => Promise<EstoqueItem[] | null>;
  /** Modo "Fiquei com uma peça": nada pré-selecionado, a cliente marca o que está na etiqueta. */
  confirmarEtiqueta?: boolean;
}) {
  const { addItem } = useCart();
  const padrao = defaultSelection(produto);
  const [cor, setCor] = useState(confirmarEtiqueta ? '' : padrao.color);
  const [tamanho, setTamanho] = useState(confirmarEtiqueta ? '' : padrao.size);
  const [quantidade, setQuantidade] = useState(1);
  const [enviando, setEnviando] = useState(false);
  // O estado só atualiza depois do clique; o ref trava o segundo toque que chega antes disso.
  const travado = useRef(false);
  const [aviso, setAviso] = useState('');
  const [noCarrinho, setNoCarrinho] = useState(0);

  const cores = colorsForDisplay(produto);
  const tamanhos = sizesFor(produto);
  const escolheu = Boolean(cor && tamanho);
  const situacao = escolheu ? availabilityOf(produto, cor, tamanho) : 'inexistente';
  const preco = getVariantPrice(produto, cor || padrao.color, tamanho || padrao.size);
  const saldo = escolheu ? stockOf(produto, cor, tamanho) : 0;
  const maximo = Math.min(MAX_POR_PEDIDO, Math.max(1, saldo));

  function escolher(proximaCor: string, proximoTamanho: string) {
    setCor(proximaCor);
    setTamanho(proximoTamanho);
    setQuantidade(1);
    setAviso('');
  }

  async function adicionar() {
    const variante = findVariant(produto, cor, tamanho);
    if (!variante || travado.current) return;
    travado.current = true;

    setEnviando(true);
    try {
      // Reconfere no servidor: o saldo na tela pode ter até ~30 s.
      const itens = await reconferir();
      const doServidor = itens?.find((i) => i.id === variante.id)?.stock;
      const disponivel = doServidor ?? variante.stock;

      if (disponivel < 1) {
        const livres = tamanhos.filter((t) => {
          const v = findVariant(produto, cor, t);
          const s = v ? (itens?.find((i) => i.id === v.id)?.stock ?? v.stock) : 0;
          return t !== tamanho && s > 0;
        });
        setAviso(
          livres.length > 0
            ? `Acabou agora. Em ${cor} ainda tem: ${livres.join(', ')}.`
            : 'Acabou agora. Escolha outra cor ou tamanho.'
        );
        return;
      }

      const qtd = Math.min(quantidade, disponivel, MAX_POR_PEDIDO);
      // Sem rede, a peça entra mesmo assim: o servidor confere no pagamento.
      setAviso(itens === null ? 'Sem conexão. Vamos confirmar o estoque no pagamento.' : '');
      addItem({ productId: produto.id, size: tamanho, color: cor, quantity: qtd });
      setNoCarrinho((n) => n + qtd);
      if (variante.id) {
        trackAddToCart(
          { variantId: variante.id, quantity: qtd, unitPrice: preco },
          `${produto.name} — ${cor} ${tamanho}`
        );
      }
    } finally {
      travado.current = false;
      setEnviando(false);
    }
  }

  return (
    <article className="border border-ink/15 bg-paper p-4">
      <div className="flex gap-3">
        {produto.images?.[0] && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={produto.images[0]} alt={produto.name} className="h-24 w-20 object-cover" />
        )}
        <div className="min-w-0">
          <h3 className="font-bold leading-tight">{produto.name}</h3>
          {produto.code && <p className="text-sm text-ink/60">Código {produto.code}</p>}
          <p className="mt-1 font-semibold">{formatPrice(preco)}</p>
        </div>
      </div>

      {confirmarEtiqueta && (
        <p className="mt-3 text-sm font-semibold">Marque a cor e o tamanho que estão na etiqueta:</p>
      )}

      <p className="eyebrow mt-3">Cor</p>
      <div className="mt-1 flex flex-wrap gap-2">
        {cores.map((c) => (
          <button
            key={c}
            type="button"
            onClick={() => escolher(c, tamanho)}
            aria-pressed={c === cor}
            className={`min-h-11 border px-4 text-sm ${FOCO} ${
              c === cor ? 'border-ink bg-ink text-white' : 'border-ink/25'
            }`}
          >
            {c}
          </button>
        ))}
      </div>

      <p className="eyebrow mt-3">Tamanho</p>
      <div className="mt-1 flex flex-wrap gap-2.5">
        {tamanhos.map((t) => {
          const s = cor ? stockOf(produto, cor, t) : 0;
          const esgotado = cor !== '' && s < 1;
          return (
            <button
              key={t}
              type="button"
              onClick={() => escolher(cor, t)}
              aria-pressed={t === tamanho}
              aria-label={
                cor
                  ? `${t}, ${esgotado ? 'esgotado, toque para pedir aviso' : rotuloDeEstoque(s)}`
                  : t
              }
              className={`min-h-12 min-w-16 border px-3 py-1 text-center ${FOCO} ${
                t === tamanho ? 'border-ink bg-ink text-white' : 'border-ink/25'
              }`}
            >
              <span className={`block text-base font-semibold ${esgotado ? 'line-through' : ''}`}>{t}</span>
              {cor && (
                <span className={`block text-xs leading-tight ${esgotado ? 'font-semibold' : ''}`}>
                  {esgotado ? 'Esgotado' : rotuloDeEstoque(s)}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {escolheu && situacao === 'disponivel' && (
        <div className="mt-4 flex items-center gap-3">
          <div className="flex items-center border border-ink/25" aria-label="Quantidade">
            <button
              type="button"
              onClick={() => setQuantidade((q) => Math.max(1, q - 1))}
              aria-label="Diminuir quantidade"
              className={`h-11 w-11 text-lg ${FOCO}`}
            >
              −
            </button>
            <span className="w-8 text-center font-semibold" aria-live="polite">
              {quantidade}
            </span>
            <button
              type="button"
              onClick={() => setQuantidade((q) => Math.min(maximo, q + 1))}
              aria-label="Aumentar quantidade"
              className={`h-11 w-11 text-lg ${FOCO}`}
            >
              +
            </button>
          </div>
          <button type="button" onClick={adicionar} disabled={enviando} className="btn-primary flex-1">
            {enviando ? 'Conferindo…' : 'Adicionar ao carrinho'}
          </button>
        </div>
      )}

      {!escolheu && (
        <button type="button" disabled className="btn-primary mt-4 w-full opacity-60">
          {confirmarEtiqueta ? 'Marque a cor e o tamanho da etiqueta' : 'Escolha cor e tamanho'}
        </button>
      )}

      {escolheu && situacao !== 'disponivel' && (
        <div className="mt-4">
          <p className="text-sm font-semibold">Esta combinação está esgotada.</p>
          <StockAlertForm productId={produto.id} color={cor} size={tamanho} />
        </div>
      )}

      {aviso && (
        <p role="alert" className="mt-3 text-sm font-bold">
          {aviso}
        </p>
      )}
      {noCarrinho > 0 && (
        <p role="status" className="mt-3 text-sm font-semibold">
          ✓ No carrinho: {noCarrinho} un desta peça
        </p>
      )}
    </article>
  );
}
