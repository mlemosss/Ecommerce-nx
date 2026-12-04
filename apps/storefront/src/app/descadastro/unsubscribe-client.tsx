'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3333/api';

type Estado = 'carregando' | 'confirmar' | 'saiu-carrinho' | 'saiu-newsletter' | 'voltou' | 'erro';

/** A mensagem que a API mandou (ex.: limite de tentativas), ou uma genérica. */
async function mensagemDeErro(res: Response | null, padrao: string): Promise<string> {
  if (!res) return padrao;
  const body = (await res.json().catch(() => ({}))) as { message?: string | string[] };
  const message = Array.isArray(body.message) ? body.message[0] : body.message;
  return message || padrao;
}

/**
 * Descadastro, aberto pelo link no rodapé do e-mail. `?c=` é o lembrete de
 * carrinho; `?t=` é a newsletter.
 *
 * A newsletter pede um clique em "Sair da lista", sem login: antivírus de
 * e-mail corporativo abre os links da mensagem sozinho, e sair ao carregar a
 * página tirava gente da lista sem ela saber. Quem usa o Gmail ou o Yahoo nem
 * chega aqui — o botão "cancelar inscrição" deles fala direto com a API.
 */
export function UnsubscribeClient() {
  const searchParams = useSearchParams();
  const cartId = searchParams.get('c') ?? '';
  const token = searchParams.get('t') ?? '';
  const [estado, setEstado] = useState<Estado>(token ? 'confirmar' : 'carregando');
  const [email, setEmail] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [aviso, setAviso] = useState('');

  useEffect(() => {
    if (token) {
      setEstado('confirmar');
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

  async function postarToken(caminho: string): Promise<Response | null> {
    return fetch(`${API_URL}${caminho}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token }),
    }).catch(() => null);
  }

  async function sairDaLista() {
    setEnviando(true);
    setAviso('');
    const res = await postarToken('/newsletter/descadastro');
    setEnviando(false);
    if (res?.ok) {
      const body = (await res.json().catch(() => ({}))) as { email?: string };
      setEmail(body.email ?? '');
      setEstado('saiu-newsletter');
      return;
    }
    if (res?.status === 404) return setEstado('erro');
    setAviso(await mensagemDeErro(res, 'Não foi possível tirar seu e-mail agora. Tente de novo em alguns minutos.'));
  }

  async function voltarParaLista() {
    setEnviando(true);
    setAviso('');
    const res = await postarToken('/newsletter/voltar');
    setEnviando(false);
    if (res?.ok) return setEstado('voltou');
    setAviso(await mensagemDeErro(res, 'Não foi possível te colocar de volta agora. Tente de novo em alguns minutos.'));
  }

  return (
    <div className="container-page flex flex-col items-center gap-5 py-28 text-center">
      <p className="eyebrow text-ink/50">Descadastro</p>

      {estado === 'carregando' && (
        <p className="text-sm text-ink/60" role="status">
          Removendo seu e-mail...
        </p>
      )}

      {estado === 'confirmar' && (
        <>
          <h1 className="section-title">Quer sair da lista?</h1>
          <p className="max-w-md text-sm leading-relaxed text-ink/60">
            Você para de receber novidades e promoções da NO EXCUSE por e-mail. E-mails dos seus pedidos (confirmação,
            envio, rastreio) continuam chegando normalmente.
          </p>
          <button type="button" onClick={sairDaLista} disabled={enviando} className="btn-primary">
            {enviando ? 'Saindo...' : 'Sair da lista'}
          </button>
        </>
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

      {aviso && (
        <p className="max-w-md text-sm text-red-600" role="alert">
          {aviso}
        </p>
      )}

      <Link href="/produtos" className="btn-primary mt-2">
        Voltar para a loja
      </Link>

      {estado === 'saiu-newsletter' && (
        <button
          type="button"
          onClick={voltarParaLista}
          disabled={enviando}
          className="text-xs text-ink/50 underline underline-offset-2"
        >
          Saiu sem querer? Voltar para a lista
        </button>
      )}
    </div>
  );
}
