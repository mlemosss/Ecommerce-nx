'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3333/api';

type Estado = 'carregando' | 'saiu-carrinho' | 'saiu-newsletter' | 'voltou' | 'erro';

/**
 * Descadastro de um clique, aberto pelo link no rodapé do e-mail.
 *
 * Acontece sozinho ao abrir a página: obrigar a clicar mais uma vez, ou a fazer
 * login, é exatamente o atrito que a LGPD não admite para o direito de oposição.
 *
 * `?c=` é o lembrete de carrinho; `?t=` é a newsletter.
 */
export function UnsubscribeClient() {
  const searchParams = useSearchParams();
  const cartId = searchParams.get('c') ?? '';
  const token = searchParams.get('t') ?? '';
  const [estado, setEstado] = useState<Estado>('carregando');
  const [email, setEmail] = useState('');

  useEffect(() => {
    if (token) {
      fetch(`${API_URL}/newsletter/descadastro`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token }),
      })
        .then(async (res) => {
          if (!res.ok) return setEstado('erro');
          const body = (await res.json().catch(() => ({}))) as { email?: string };
          setEmail(body.email ?? '');
          setEstado('saiu-newsletter');
        })
        .catch(() => setEstado('erro'));
      return;
    }
    if (cartId) {
      fetch(`${API_URL}/abandoned-cart/${encodeURIComponent(cartId)}/unsubscribe`, { method: 'POST' })
        .then((res) => setEstado(res.ok ? 'saiu-carrinho' : 'erro'))
        .catch(() => setEstado('erro'));
      return;
    }
    setEstado('erro');
  }, [cartId, token]);

  async function voltarParaLista() {
    const res = await fetch(`${API_URL}/newsletter`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email }),
    }).catch(() => null);
    if (res?.ok) setEstado('voltou');
  }

  return (
    <div className="container-page flex flex-col items-center gap-5 py-28 text-center">
      <p className="eyebrow text-ink/50">Descadastro</p>

      {estado === 'carregando' && (
        <p className="text-sm text-ink/60" role="status">
          Removendo seu e-mail...
        </p>
      )}

      {estado === 'saiu-carrinho' && (
        <>
          <h1 className="section-title">Pronto, você saiu da lista</h1>
          <p className="max-w-md text-sm leading-relaxed text-ink/60">
            Apagamos seu e-mail dos lembretes de carrinho. Você continua recebendo apenas os avisos dos pedidos que
            fizer.
          </p>
        </>
      )}

      {estado === 'saiu-newsletter' && (
        <>
          <h1 className="section-title">Pronto, você saiu da lista</h1>
          <p className="max-w-md text-sm leading-relaxed text-ink/60">
            {email ? <strong>{email}</strong> : 'Seu e-mail'} não vai mais receber novidades e promoções. E-mails dos
            seus pedidos (confirmação, envio, rastreio) continuam chegando normalmente.
          </p>
          <p className="max-w-md text-sm leading-relaxed text-ink/60">
            Se o seu cupom de boas-vindas ainda não foi usado, ele continua valendo.
          </p>
        </>
      )}

      {estado === 'voltou' && (
        <>
          <h1 className="section-title">Que bom, você voltou</h1>
          <p className="max-w-md text-sm leading-relaxed text-ink/60">
            Você volta a receber nossas novidades por e-mail.
          </p>
        </>
      )}

      {estado === 'erro' && (
        <>
          <h1 className="section-title">Link não encontrado</h1>
          <p className="max-w-md text-sm leading-relaxed text-ink/60">
            Esse link de descadastro não é válido. Se você continua recebendo nossos e-mails, responda qualquer um
            deles pedindo para sair, que a gente tira na mão.
          </p>
        </>
      )}

      <Link href="/produtos" className="btn-primary mt-2">
        Voltar para a loja
      </Link>

      {estado === 'saiu-newsletter' && email && (
        <button type="button" onClick={voltarParaLista} className="text-xs text-ink/50 underline underline-offset-2">
          Saiu sem querer? Voltar para a lista
        </button>
      )}
    </div>
  );
}
