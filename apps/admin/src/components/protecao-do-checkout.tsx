'use client';

import { useEffect, useState } from 'react';
import { api } from '../lib/api';

interface Situacao {
  captcha: boolean;
  tresDS: boolean;
  alertaPorEmail: boolean;
  recusas24h: number;
  bloqueiosAtivos: number;
}

/**
 * Cartões recusados e bloqueios de agora, em cima da lista de pedidos.
 *
 * Só aparece quando há o que mostrar. Em dia normal seria mais uma faixa que
 * ninguém lê. O que falta configurar fica em Gerencial, com as outras pendências.
 */
export function ProtecaoDoCheckout() {
  const [situacao, setSituacao] = useState<Situacao | null>(null);
  const [liberando, setLiberando] = useState(false);
  const [aviso, setAviso] = useState('');

  function carregar() {
    // Informação de apoio: se falhar, a lista de pedidos segue sem ela.
    api
      .get<Situacao>('/checkout/protecao')
      .then(setSituacao)
      .catch(() => setSituacao(null));
  }
  useEffect(carregar, []);

  async function liberar() {
    const confirmado = window.confirm(
      'Liberar o cartão para todos que estão pausados agora?\n\n' +
        'Use quando uma cliente de verdade foi barrada. Quem repetir recusas é pausado de novo.'
    );
    if (!confirmado) return;
    setLiberando(true);
    setAviso('');
    try {
      await api.post('/checkout/protecao/liberar', {});
      setAviso('Pronto, já dá para tentar o cartão de novo.');
      carregar();
    } catch {
      setAviso('Não foi possível liberar agora. Tente de novo.');
    } finally {
      setLiberando(false);
    }
  }

  const temNovidade = situacao && (situacao.recusas24h > 0 || situacao.bloqueiosAtivos > 0);
  if (!temNovidade && !aviso) return null;

  return (
    <div className="mb-3 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-800">
      {temNovidade && (
        <p>
          <span className="font-semibold">
            {situacao.recusas24h === 1
              ? '1 cartão recusado nas últimas 24 horas'
              : `${situacao.recusas24h} cartões recusados nas últimas 24 horas`}
          </span>
          {situacao.bloqueiosAtivos > 0 && ' · há quem esteja com o cartão pausado por segurança'}
        </p>
      )}
      {situacao && situacao.bloqueiosAtivos > 0 && (
        <button
          type="button"
          onClick={liberar}
          disabled={liberando}
          className="mt-2 rounded-lg bg-amber-800 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
        >
          {liberando ? 'Liberando...' : 'Liberar o cartão agora'}
        </button>
      )}
      {aviso && <p className="mt-1 text-xs">{aviso}</p>}
    </div>
  );
}
