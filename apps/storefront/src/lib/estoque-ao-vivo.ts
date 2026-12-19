import type { Product } from './types';

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3333/api';

export interface EstoqueItem {
  id: string;
  stock: number;
}

/**
 * Prazo da consulta. Sem ele, uma requisição pendurada deixaria o botão
 * "Conferindo…" travado para sempre. AbortController + setTimeout (e não
 * `AbortSignal.timeout`) porque funciona em qualquer navegador e no jsdom dos
 * testes, e o timer é limpo quando a resposta chega.
 */
export const PRAZO_ESTOQUE_MS = 8000;

function eItemValido(i: unknown): i is EstoqueItem {
  const item = i as Partial<EstoqueItem> | null;
  return !!item && typeof item.id === 'string' && typeof item.stock === 'number' && Number.isFinite(item.stock);
}

/**
 * Saldo de cada variação. Só ids e números: nunca baixa foto nem catálogo.
 * Sem `cache: 'no-store'` de propósito: o endpoint é feito para a CDN e o
 * navegador guardarem ~20 s.
 */
export async function buscarEstoque(): Promise<EstoqueItem[]> {
  const controle = new AbortController();
  const timer = setTimeout(() => controle.abort(), PRAZO_ESTOQUE_MS);
  try {
    const res = await fetch(`${API_URL}/catalog/stock`, { signal: controle.signal });
    if (!res.ok) throw new Error(`estoque respondeu ${res.status}`);
    const dados: unknown = await res.json();
    // Um 200 com corpo inesperado (página de erro de proxy, objeto) vira falha:
    // o hook mantém o último saldo e marca "desatualizado", em vez de
    // `aplicarEstoque` quebrar dentro do useMemo e apagar a /mala.
    if (!Array.isArray(dados)) throw new Error('estoque respondeu algo que não é lista');
    return dados.filter(eItemValido);
  } finally {
    clearTimeout(timer);
  }
}

/** Devolve cópias dos produtos com o saldo trocado; não mexe nos originais. */
export function aplicarEstoque(produtos: Product[], itens: EstoqueItem[]): Product[] {
  const saldo = new Map(itens.map((i) => [i.id, i.stock]));
  return produtos.map((p) => ({
    ...p,
    variants: p.variants?.map((v) => (saldo.has(v.id) ? { ...v, stock: saldo.get(v.id) as number } : v)),
  }));
}

/** 30 s com variação de ±5 s, para as abas não baterem juntas no servidor. */
export function proximoIntervalo(): number {
  return 25_000 + Math.floor(Math.random() * 10_001);
}
