'use client';

import Link from 'next/link';
import { useMemo, useRef, useState, type FormEvent } from 'react';
import { useCart } from '../../lib/cart-context';
import { useProducts } from '../../lib/products-context';
import { useEstoqueAoVivo } from '../../lib/use-estoque-ao-vivo';
import { achaPorCodigo, buscarProdutos, sugerirCodigos } from '../../lib/mala-busca';
import { MalaPeca } from './mala-peca';

type Modo = 'codigo' | 'busca';

const FOCO = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink';

export function MalaClient() {
  const { products, isLoaded } = useProducts();
  const { totalItems } = useCart();
  const { produtos, desatualizado, atualizar } = useEstoqueAoVivo(products);
  const [modo, setModo] = useState<Modo>('codigo');
  const [texto, setTexto] = useState('');
  /** O que foi enviado em "Ver peça"; `null` enquanto ela ainda está digitando. */
  const [enviado, setEnviado] = useState<string | null>(null);
  const campo = useRef<HTMLInputElement>(null);
  const [visiveis, setVisiveis] = useState(6);

  const digitou = texto.trim().length > 0;
  const catalogoVazio = isLoaded && products.length === 0;

  const achado = modo === 'codigo' && digitou ? achaPorCodigo(produtos, texto) : undefined;
  const sugestoes =
    modo === 'codigo' && texto.trim().length >= 3 && !achado ? sugerirCodigos(produtos, texto) : [];
  // O "não achei" só aparece depois de ela enviar: "NX-0" a meio caminho não é erro.
  const naoAchou = modo === 'codigo' && enviado !== null && !achado;
  const resultados = modo === 'busca' ? buscarProdutos(produtos, texto) : [];

  // Vitrine: antes de ela digitar, a tela já mostra peças (as com estoque primeiro).
  const vitrine = useMemo(() => {
    const comSaldo = (p: (typeof produtos)[number]) => (p.variants ?? []).some((v) => v.stock > 0);
    return [...produtos].sort((a, b) => Number(comSaldo(b)) - Number(comSaldo(a)));
  }, [produtos]);
  const mostrarVitrine = !digitou && vitrine.length > 0;

  function trocarModo(novo: Modo) {
    setModo(novo);
    setTexto('');
    setEnviado(null);
    campo.current?.focus();
  }

  function enviar(e: FormEvent) {
    e.preventDefault();
    if (digitou) setEnviado(texto);
  }

  return (
    <main className={`mx-auto max-w-xl px-4 py-6 ${totalItems > 0 ? 'pb-28' : ''}`}>
      <h1 className="text-2xl font-black">Sua mala de provas</h1>
      <p className="mt-1 text-sm text-ink/60">
        Fique com o que serviu, veja o estoque e peça outro tamanho. O que sobrar, é só devolver.
      </p>

      <div className="mt-4 grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={() => trocarModo('codigo')}
          aria-pressed={modo === 'codigo'}
          className={`min-h-12 px-3 text-sm font-bold ${FOCO} ${
            modo === 'codigo' ? 'bg-ink text-white' : 'border border-ink/25'
          }`}
        >
          Fiquei com uma peça
        </button>
        <button
          type="button"
          onClick={() => trocarModo('busca')}
          aria-pressed={modo === 'busca'}
          className={`min-h-12 px-3 text-sm font-bold ${FOCO} ${
            modo === 'busca' ? 'bg-ink text-white' : 'border border-ink/25'
          }`}
        >
          Buscar outra peça
        </button>
      </div>

      <form onSubmit={enviar} className="mt-3 flex gap-2">
        <input
          ref={campo}
          value={texto}
          onChange={(e) => {
            setTexto(e.target.value);
            setEnviado(null);
          }}
          type="text"
          inputMode="text"
          enterKeyHint={modo === 'codigo' ? 'go' : 'search'}
          autoCapitalize={modo === 'codigo' ? 'characters' : 'none'}
          autoCorrect="off"
          autoComplete="off"
          spellCheck={false}
          placeholder={
            modo === 'codigo'
              ? 'Código da etiqueta (ex.: NX-014)'
              : 'Nome, cor ou tamanho (ex.: legging preta M)'
          }
          aria-label={modo === 'codigo' ? 'Código da etiqueta' : 'Buscar peça'}
          className="input-field min-w-0 flex-1 text-base"
        />
        {modo === 'codigo' && (
          <button type="submit" className="btn-primary h-12 shrink-0 px-5">
            Ver peça
          </button>
        )}
      </form>

      {modo === 'codigo' && !digitou && (
        <p className="mt-2 text-sm text-ink/60">
          O código está na etiqueta da peça, perto da costura. Exemplo: NX-014.
        </p>
      )}

      {desatualizado && (
        <p role="status" className="mt-2 text-xs text-ink/60">
          Não consegui atualizar o estoque agora; mostrando o último saldo.
        </p>
      )}
      {!isLoaded && (
        <div className="mt-4 space-y-3" role="status" aria-label="Carregando as peças">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-24 animate-pulse bg-ink/10" />
          ))}
        </div>
      )}
      {catalogoVazio && (
        <p role="alert" className="mt-4 text-sm font-semibold">
          Não consegui carregar as peças agora. Recarregue a página em instantes.
        </p>
      )}

      <div className="mt-4 space-y-4">
        {achado && <MalaPeca key={achado.id} produto={achado} reconferir={atualizar} confirmarEtiqueta />}

        {modo === 'codigo' && !achado && (naoAchou || sugestoes.length > 0) && (
          <div className="border border-ink/15 bg-paper p-4 text-sm">
            {naoAchou && <p className="font-semibold">Não achei esse código.</p>}
            {sugestoes.length > 0 ? (
              <>
                <p className={naoAchou ? 'mt-1 text-ink/60' : 'font-semibold'}>Será que é um destes?</p>
                <ul className="mt-2 space-y-2">
                  {sugestoes.map((p) => (
                    <li key={p.id}>
                      <button
                        type="button"
                        onClick={() => {
                          setTexto(p.code ?? '');
                          setEnviado(p.code ?? '');
                        }}
                        className={`flex min-h-12 w-full items-center gap-3 border border-ink/15 p-2 text-left ${FOCO}`}
                      >
                        {p.images?.[0] && (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={p.images[0]} alt="" className="h-12 w-10 object-cover" />
                        )}
                        <span>
                          <strong>{p.code}</strong> · {p.name}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <p className="mt-1 text-ink/60">
                Confira a etiqueta ou toque em “Buscar outra peça” para procurar pelo nome.
              </p>
            )}
          </div>
        )}

        {modo === 'busca' &&
          resultados.map((p) => <MalaPeca key={p.id} produto={p} reconferir={atualizar} consulta={texto} />)}

        {modo === 'busca' && texto.trim().length >= 3 && resultados.length === 0 && isLoaded && (
          <p className="text-sm text-ink/60">
            Nenhuma peça com esses termos. Tente só o nome ou a cor — ou toque no botão verde do
            WhatsApp para falar com a gente.
          </p>
        )}
      </div>

      {mostrarVitrine && (
        <section className="mt-6" aria-labelledby="vitrine-titulo">
          <h2 id="vitrine-titulo" className="text-sm font-bold uppercase tracking-wide text-ink/60">
            {modo === 'codigo' ? 'Ou escolha uma peça' : 'Peças para ver agora'}
          </h2>
          <div className="mt-3 space-y-4">
            {vitrine.slice(0, visiveis).map((p) => (
              <MalaPeca key={p.id} produto={p} reconferir={atualizar} />
            ))}
          </div>
          {visiveis < vitrine.length && (
            <button
              type="button"
              onClick={() => setVisiveis((n) => n + 6)}
              className={`mt-4 min-h-12 w-full border border-ink/25 text-sm font-bold ${FOCO}`}
            >
              Ver mais peças
            </button>
          )}
        </section>
      )}

      {totalItems > 0 && (
        // `pr-24` deixa o canto livre para o botão flutuante do WhatsApp.
        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-ink/15 bg-paper p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pr-24">
          <Link href="/checkout" className="btn-primary w-full">
            Finalizar compra ({totalItems})
          </Link>
        </div>
      )}
    </main>
  );
}
