'use client';

import { useEffect, useRef, useState } from 'react';

const SCRIPT = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

interface Turnstile {
  render(onde: HTMLElement, opcoes: Record<string, unknown>): string;
  remove(id: string): void;
}

declare global {
  interface Window {
    turnstile?: Turnstile;
  }
}

let carregando: Promise<Turnstile> | null = null;

/** Uma vez por página. Falha não fica guardada: a próxima tentativa recomeça. */
function carregarTurnstile(): Promise<Turnstile> {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  carregando ??= new Promise<Turnstile>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = SCRIPT;
    script.async = true;
    script.onload = () =>
      window.turnstile ? resolve(window.turnstile) : reject(new Error('Turnstile não iniciou'));
    script.onerror = () => {
      script.remove();
      reject(new Error('Turnstile não carregou'));
    };
    document.head.appendChild(script);
  }).catch((err) => {
    carregando = null;
    throw err;
  });
  return carregando;
}

/**
 * A verificação anti-robô do cartão.
 *
 * Só aparece no cartão, e quem confere é a API. Se não carregar (bloqueador de
 * anúncio, rede da empresa), diz isso e aponta o Pix: ficar em branco faria a
 * cliente tocar em "Confirmar" sem entender por que não passa.
 *
 * Cada prova vale uma compra. Para pedir outra, quem usa troca a `key`.
 */
export function VerificacaoAntiRobo({
  siteKey,
  onProva,
}: {
  siteKey: string;
  onProva: (token: string | null) => void;
}) {
  const caixa = useRef<HTMLDivElement>(null);
  const avisar = useRef(onProva);
  avisar.current = onProva;
  const [falhou, setFalhou] = useState(false);

  useEffect(() => {
    let id: string | null = null;
    let saiu = false;
    avisar.current(null);

    carregarTurnstile()
      .then((turnstile) => {
        if (saiu || !caixa.current) return;
        id = turnstile.render(caixa.current, {
          sitekey: siteKey,
          language: 'pt-br',
          theme: 'light',
          size: 'flexible',
          // O campo escondido que ele criaria iria junto num envio comum do formulário.
          'response-field': false,
          callback: (token: string) => {
            setFalhou(false);
            avisar.current(token);
          },
          'expired-callback': () => avisar.current(null),
          'error-callback': () => {
            avisar.current(null);
            setFalhou(true);
          },
        });
      })
      .catch(() => {
        if (!saiu) setFalhou(true);
      });

    return () => {
      saiu = true;
      if (id) window.turnstile?.remove(id);
    };
  }, [siteKey]);

  return (
    <div className="mt-4">
      <div ref={caixa} />
      {falhou && (
        <p className="mt-2 text-xs leading-relaxed text-ink/70" role="status">
          A verificação de segurança não carregou. Desative o bloqueador de anúncios e atualize a
          página, ou escolha Pix, que não precisa dela.
        </p>
      )}
    </div>
  );
}
