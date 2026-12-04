'use client';

import Link from 'next/link';
import { useState, type FormEvent } from 'react';

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3333/api';

/**
 * "Esqueci a senha". Manda o mesmo link de criar senha do cadastro; a resposta
 * é igual exista ou não a conta, para a tela não revelar quem é cliente.
 */
export default function EsqueciSenhaPage() {
  const [email, setEmail] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [mensagem, setMensagem] = useState('');
  const [erro, setErro] = useState('');

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setErro('');
    setEnviando(true);
    try {
      const res = await fetch(`${API_URL}/customer-auth/forgot-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim() }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        const msg = Array.isArray(body?.message) ? body.message[0] : body?.message;
        setErro(msg || 'Não foi possível enviar agora. Tente de novo.');
        return;
      }
      setMensagem(body?.message ?? 'Se existir uma conta com esse e-mail, você vai receber um link.');
    } catch {
      setErro('Não foi possível enviar agora. Tente de novo.');
    } finally {
      setEnviando(false);
    }
  }

  return (
    <div className="container-page flex min-h-[70vh] flex-col items-center justify-center py-12">
      <div className="w-full max-w-sm">
        <p className="eyebrow text-center text-ink/50">Minha conta</p>
        <h1 className="section-title mt-3 text-center">Esqueci a senha</h1>

        {mensagem ? (
          <p role="status" className="mt-8 text-center text-sm leading-relaxed text-ink/70">
            {mensagem} O link vale por 1 hora.
          </p>
        ) : (
          <form onSubmit={handleSubmit} className="mt-8 space-y-4">
            <label htmlFor="esqueci-email" className="sr-only">
              E-mail
            </label>
            <input
              id="esqueci-email"
              required
              type="email"
              autoComplete="email"
              placeholder="E-mail da sua conta"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full border border-ink/20 px-5 py-4 text-sm focus:border-ink focus:outline-none"
            />
            {erro && (
              <p role="alert" className="text-sm text-red-600">
                {erro}
              </p>
            )}
            <button type="submit" disabled={enviando} className="btn-primary w-full">
              {enviando ? 'Enviando...' : 'Mandar link'}
            </button>
          </form>
        )}

        <p className="mt-6 text-center text-sm text-ink/70">
          <Link href="/conta/entrar" className="font-semibold underline underline-offset-4">
            Voltar para entrar
          </Link>
        </p>
      </div>
    </div>
  );
}
