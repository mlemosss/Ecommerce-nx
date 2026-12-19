import type { Product } from './types';

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3333/api';

export interface EstoqueItem {
  id: string;
  stock: number;
}

/** Saldo de cada variação. Só ids e números: nunca baixa foto nem catálogo. */
export async function buscarEstoque(): Promise<EstoqueItem[]> {
  const res = await fetch(`${API_URL}/catalog/stock`);
  if (!res.ok) throw new Error(`estoque respondeu ${res.status}`);
  return res.json();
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
