'use client';

import { useState, type FormEvent } from 'react';
import { subscribeNewsletter } from '../lib/api';

/**
 * Antes este formulário mostrava "Prontinho!" e jogava o e-mail fora. Agora o
 * "Prontinho!" só aparece depois que a API guardou o cadastro.
 */
export function NewsletterForm({ comDesconto }: { comDesconto: boolean }) {
  const [email, setEmail] = useState('');
  const [estado, setEstado] = useState<'livre' | 'enviando' | 'feito'>('livre');
  const [erro, setErro] = useState('');

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!email || estado === 'enviando') return;
    setEstado('enviando');
    setErro('');
    const r = await subscribeNewsletter(email.trim());
    if (r.ok) {
      setEstado('feito');
    } else {
      setErro(r.message);
      setEstado('livre');
    }
  }

  if (estado === 'feito') {
    return (
      <p role="status" className="border border-ink/15 bg-white px-6 py-4 text-sm font-medium text-ink">
        Prontinho! {comDesconto ? 'Seu cupom está a caminho de' : 'Você vai receber nossas novidades em'} {email}.
      </p>
    );
  }

  return (
    <div className="w-full max-w-md">
      <form onSubmit={handleSubmit} className="flex w-full flex-col gap-3 sm:flex-row">
        <label htmlFor="newsletter-email" className="sr-only">
          Seu melhor e-mail
        </label>
        <input
          id="newsletter-email"
          type="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="Seu melhor e-mail"
          className="w-full flex-1 border border-ink/20 bg-white px-5 py-4 text-sm text-ink placeholder:text-ink/50 focus:border-ink focus:outline-none"
        />
        <button type="submit" disabled={estado === 'enviando'} className="btn-primary shrink-0 disabled:opacity-60">
          {estado === 'enviando' ? 'Enviando...' : comDesconto ? 'Quero descontos' : 'Quero receber'}
        </button>
      </form>
      {erro && (
        <p role="alert" className="mt-2 text-sm text-red-600">
          {erro}
        </p>
      )}
      <p className="mt-3 text-xs leading-relaxed text-ink/50">
        Ao se cadastrar você aceita receber novidades e promoções da NO EXCUSE por e-mail. Dá para sair a qualquer
        momento, pelo link no fim de cada e-mail.
      </p>
    </div>
  );
}
