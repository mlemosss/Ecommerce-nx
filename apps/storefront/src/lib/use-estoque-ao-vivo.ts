'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Product } from './types';
import { aplicarEstoque, buscarEstoque, proximoIntervalo, type EstoqueItem } from './estoque-ao-vivo';

/** Sem toque na tela por tanto tempo, a atualização para até a pessoa voltar. */
const OCIOSO_MS = 10 * 60 * 1000;

/**
 * Saldo de estoque que se atualiza sozinho enquanto a aba está aberta e a
 * pessoa está por perto. Lê ao abrir, ao voltar para a aba e a cada ~30 s; para
 * depois de 10 min sem toque. Em falha de rede mantém o último saldo conhecido
 * e marca `desatualizado`.
 */
export function useEstoqueAoVivo(produtos: Product[]) {
  const [itens, setItens] = useState<EstoqueItem[] | null>(null);
  const [desatualizado, setDesatualizado] = useState(false);
  const ultimoToque = useRef(Date.now());
  // Uma resposta que chega depois de desmontar não pode mexer no estado.
  const montado = useRef(true);

  useEffect(() => {
    montado.current = true;
    return () => {
      montado.current = false;
    };
  }, []);

  const atualizar = useCallback(async (): Promise<EstoqueItem[] | null> => {
    try {
      const novos = await buscarEstoque();
      if (montado.current) {
        setItens(novos);
        setDesatualizado(false);
      }
      return novos;
    } catch {
      if (montado.current) setDesatualizado(true);
      return null;
    }
  }, []);

  useEffect(() => {
    let ativo = true;
    let rodando = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const agendar = () => {
      timer = setTimeout(passo, proximoIntervalo());
    };
    const passo = async () => {
      if (!ativo) return;
      if (Date.now() - ultimoToque.current > OCIOSO_MS) {
        // Ocioso: para o laço; o próximo toque (ou voltar para a aba) religa.
        rodando = false;
        return;
      }
      // Aba escondida não consulta o servidor, mas o laço segue vivo.
      if (document.visibilityState === 'visible') await atualizar();
      if (ativo) agendar();
    };
    const iniciar = () => {
      if (rodando) return;
      rodando = true;
      agendar();
    };
    const tocar = () => {
      const estavaParada = !rodando;
      ultimoToque.current = Date.now();
      if (estavaParada) {
        void atualizar();
        iniciar();
      }
    };
    const aoVoltarParaAba = () => {
      if (document.visibilityState !== 'visible') return;
      ultimoToque.current = Date.now();
      void atualizar();
      iniciar();
    };

    void atualizar();
    iniciar();
    window.addEventListener('pointerdown', tocar);
    window.addEventListener('keydown', tocar);
    window.addEventListener('scroll', tocar, { passive: true });
    document.addEventListener('visibilitychange', aoVoltarParaAba);

    return () => {
      ativo = false;
      if (timer) clearTimeout(timer);
      window.removeEventListener('pointerdown', tocar);
      window.removeEventListener('keydown', tocar);
      window.removeEventListener('scroll', tocar);
      document.removeEventListener('visibilitychange', aoVoltarParaAba);
    };
  }, [atualizar]);

  const produtosAoVivo = useMemo(
    () => (itens ? aplicarEstoque(produtos, itens) : produtos),
    [produtos, itens]
  );

  return { produtos: produtosAoVivo, desatualizado, atualizar };
}
