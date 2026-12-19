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
import { selecaoInicial } from '../../lib/mala-selecao';
import type { EstoqueItem } from '../../lib/estoque-ao-vivo';
import { StockAlertForm } from '../../components/stock-alert-form';

/** Quantas peças iguais a loja deixa levar de uma vez (o mesmo de add-to-cart.tsx). */
const MAX_POR_PEDIDO = 10;

const FOCO = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink';

export function MalaPeca({
  produto,
  reconferir,
  confirmarEtiqueta = false,
  consulta = '',
}: {
  produto: Product;
  /** Lê o saldo no servidor agora; devolve null se a rede falhar. */
  reconferir: () => Promise<EstoqueItem[] | null>;
  /** Modo "Fiquei com uma peça": nada pré-selecionado, a cliente marca o que está na etiqueta. */
  confirmarEtiqueta?: boolean;
  /** Texto da busca: define com que cor e tamanho o cartão abre. */
  consulta?: string;
}) {
  const { addItem } = useCart();
  const padrao = defaultSelection(produto);
  const inicial = confirmarEtiqueta ? { color: '', size: '' } : selecaoInicial(produto, consulta);
  const [cor, setCor] = useState(inicial.color);
  const [tamanho, setTamanho] = useState(inicial.size);
  const [quantidade, setQuantidade] = useState(1);
  const [enviando, setEnviando] = useState(false);
  // O estado só atualiza depois do clique; o ref trava o segundo toque que chega antes disso.
  const travado = useRef(false);
  const [aviso, setAviso] = useState('');
  /** Unidades já no carrinho a partir deste cartão, por "cor tamanho". */
  const [noCarrinho, setNoCarrinho] = useState<Record<string, number>>({});
  // Quando a busca muda, o cartão reabre com o que a nova busca pede.
  const [consultaAnterior, setConsultaAnterior] = useState(consulta);
  if (consulta !== consultaAnterior) {
    setConsultaAnterior(consulta);
    setCor(inicial.color);
    setTamanho(inicial.size);
    setQuantidade(1);
    setAviso('');
  }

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

    const nome = `${cor} ${tamanho}`;
    setEnviando(true);
    try {
      // Reconfere no servidor: o saldo na tela pode ter até ~30 s.
      const itens = await reconferir();
      const doServidor = itens?.find((i) => i.id === variante.id)?.stock;
      // Sem resposta, ou sem esta variação nela: segue o saldo da tela.
      const semDado = doServidor === undefined;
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
      setAviso(
        semDado
          ? 'Sem conexão. Vamos confirmar o estoque no pagamento.'
          : qtd < quantidade
            ? `Só tinha ${qtd}; adicionamos ${qtd}.`
            : ''
      );
      setQuantidade(qtd);
      addItem({ productId: produto.id, size: tamanho, color: cor, quantity: qtd });
      setNoCarrinho((atual) => ({ ...atual, [nome]: (atual[nome] ?? 0) + qtd }));
      if (variante.id) {
        trackAddToCart(
          { variantId: variante.id, quantity: qtd, unitPrice: preco },
          `${produto.name} — ${cor} ${tamanho}`
        );
      }
    } catch {
      setAviso('Não consegui conferir, tente de novo.');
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
            disabled={enviando}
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
          const estado = cor ? availabilityOf(produto, cor, t) : 'disponivel';
          const esgotado = estado === 'esgotado';
          const naoTemos = estado === 'inexistente';
          const rotulo = naoTemos ? 'Não temos' : esgotado ? 'Esgotado' : rotuloDeEstoque(s);
          return (
            <button
              key={t}
              type="button"
              onClick={() => escolher(cor, t)}
              disabled={enviando}
              aria-pressed={t === tamanho}
              aria-label={
                cor
                  ? `${t}, ${
                      naoTemos
                        ? 'não temos esta combinação'
                        : esgotado
                          ? 'esgotado, toque para pedir aviso'
                          : rotuloDeEstoque(s)
                    }`
                  : t
              }
              className={`min-h-12 min-w-16 border px-3 py-1 text-center ${FOCO} ${
                t === tamanho ? 'border-ink bg-ink text-white' : 'border-ink/25'
              }`}
            >
              <span className={`block text-base font-semibold ${esgotado ? 'line-through' : ''}`}>{t}</span>
              {cor && (
                <span className={`block text-xs leading-tight ${esgotado || naoTemos ? 'font-semibold' : ''}`}>
                  {rotulo}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {escolheu && situacao === 'disponivel' && (
        <div className="mt-4 flex items-center gap-3">
          <div className="flex items-center border border-ink/25" role="group" aria-label="Quantidade">
            <button
              type="button"
              onClick={() => setQuantidade((q) => Math.max(1, q - 1))}
              disabled={enviando}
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
              disabled={enviando}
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

      {escolheu && situacao === 'esgotado' && (
        <div className="mt-4">
          <p className="text-sm font-semibold">Esta combinação está esgotada.</p>
          <StockAlertForm productId={produto.id} color={cor} size={tamanho} />
        </div>
      )}

      {escolheu && situacao === 'inexistente' && (
        <p role="alert" className="mt-4 text-sm font-semibold">
          {confirmarEtiqueta
            ? 'Essa combinação não existe nesta peça. Confira a etiqueta.'
            : 'Não temos essa combinação. Escolha outra cor ou tamanho.'}
        </p>
      )}

      {aviso && (
        <p role="alert" className="mt-3 text-sm font-bold">
          {aviso}
        </p>
      )}
      {Object.keys(noCarrinho).length > 0 && (
        <div role="status" className="mt-3 text-sm font-semibold">
          {Object.entries(noCarrinho).map(([nome, n]) => (
            <p key={nome}>
              ✓ No carrinho: {n} un · {nome}
            </p>
          ))}
        </div>
      )}
    </article>
  );
}
