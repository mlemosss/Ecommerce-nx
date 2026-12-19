import type { Product } from './types';
import { semAcento } from './mala-busca';
import { findVariant, sizesFor, defaultSelection, colorsForDisplay, stockOf } from './availability';

const TAMANHO = /^(pp|p|m|g|gg|xg)$/;

/** Tira gênero e plural do fim: preta, preto e pretas viram "pret". */
function radical(palavra: string): string {
  return palavra.length > 3 ? palavra.replace(/[aos]+$/, '') : palavra;
}

function palavras(texto: string): string[] {
  return semAcento(texto)
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map(radical);
}

/**
 * Cor e tamanho com que o cartão abre numa busca.
 *
 * Se a consulta cita um tamanho ou uma cor, só entra o que bate com ela: um
 * tamanho citado que a peça não tem fica em branco (nunca outro no lugar), e o
 * mesmo vale para a cor. Sem tamanho nem cor na consulta, vale o padrão da loja
 * (primeira combinação com estoque).
 */
export function selecaoInicial(produto: Product, consulta: string): { color: string; size: string } {
  const termos = semAcento(consulta).split(/\s+/).filter(Boolean);
  const tamanhosCitados = termos.filter((t) => TAMANHO.test(t));
  const outros = termos.filter((t) => !TAMANHO.test(t)).map(radical).filter((t) => t.length >= 3);

  const cores = colorsForDisplay(produto);
  const coresCitadas = cores.filter((c) => {
    const doCor = palavras(c);
    return outros.some((t) => doCor.includes(t));
  });

  if (tamanhosCitados.length === 0 && coresCitadas.length === 0) return defaultSelection(produto);

  const tamanhos = sizesFor(produto);
  const tamanho = tamanhosCitados.length
    ? (tamanhos.find((t) => semAcento(t) === tamanhosCitados[0]) ?? '')
    : '';
  const candidatas = coresCitadas.length ? coresCitadas : cores;
  const existe = (c: string, t: string) => Boolean(findVariant(produto, c, t));

  if (tamanhosCitados.length > 0) {
    if (!tamanho) {
      // Tamanho que a peça não tem: nenhum tamanho marcado; a cor só se foi citada.
      return { color: coresCitadas[0] ?? '', size: '' };
    }
    const comEstoque = candidatas.find((c) => stockOf(produto, c, tamanho) > 0);
    if (comEstoque) return { color: comEstoque, size: tamanho };
    // Esgotado: a cor só vai marcada se a consulta a citou; senão a cliente escolhe.
    return { color: coresCitadas.find((c) => existe(c, tamanho)) ?? coresCitadas[0] ?? '', size: tamanho };
  }

  // Só cor citada: a primeira cor citada e o primeiro tamanho dela com estoque.
  const cor = coresCitadas.find((c) => tamanhos.some((t) => stockOf(produto, c, t) > 0)) ?? coresCitadas[0];
  const primeiro = tamanhos.find((t) => stockOf(produto, cor, t) > 0);
  return { color: cor, size: primeiro ?? '' };
}
