import type { Product } from './types';

export function semAcento(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim();
}

/**
 * O código na forma que se compara: sem acento, sem hífen nem espaço, e a letra
 * O vira zero. A cliente digita "nx-o14" com a etiqueta na mão; a mesma regra
 * vale dos dois lados da comparação, então códigos com a letra O continuam
 * distintos entre si.
 */
export function chaveDoCodigo(texto: string): string {
  return semAcento(texto).replace(/[^a-z0-9]/g, '').replace(/o/g, '0');
}

/** Tira gênero e plural do fim da palavra: preta, preto e pretas viram "pret". */
function radical(palavra: string): string {
  return palavra.length > 3 ? palavra.replace(/[aos]+$/, '') : palavra;
}

function radicais(texto: string): string {
  return semAcento(texto)
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map(radical)
    .join(' ');
}

/** Termos de tamanho casam só com o tamanho exato, nunca por pedaço de palavra. */
const TAMANHO = /^(pp|p|m|g|gg|xg)$/;

function temTamanho(produto: Product, tamanho: string): boolean {
  const doProduto = [...(produto.sizes ?? []), ...(produto.variants ?? []).map((v) => v.size)];
  return doProduto.some((t) => semAcento(t) === tamanho);
}

export function achaPorCodigo(produtos: Product[], digitado: string): Product | undefined {
  const chave = chaveDoCodigo(digitado);
  if (!chave) return undefined;
  return produtos.find((p) => p.code && chaveDoCodigo(p.code) === chave);
}

function distancia(a: string, b: string): number {
  const linha = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let anterior = linha[0];
    linha[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const guardado = linha[j];
      linha[j] = Math.min(
        linha[j] + 1,
        linha[j - 1] + 1,
        anterior + (a[i - 1] === b[j - 1] ? 0 : 1)
      );
      anterior = guardado;
    }
  }
  return linha[b.length];
}

/** Até `max` produtos cujo código está a no máximo 2 letras do digitado. */
export function sugerirCodigos(produtos: Product[], digitado: string, max = 3): Product[] {
  const chave = chaveDoCodigo(digitado);
  if (!chave) return [];
  return produtos
    .filter((p) => p.code)
    .map((p) => ({ p, d: distancia(chave, chaveDoCodigo(p.code as string)) }))
    .filter(({ d }) => d <= 2)
    .sort((x, y) => x.d - y.d || (x.p.code as string).localeCompare(y.p.code as string))
    .slice(0, max)
    .map(({ p }) => p);
}

/** Todos os termos precisam casar (E). Consulta vazia não devolve nada. */
export function buscarProdutos(produtos: Product[], consulta: string): Product[] {
  const termos = semAcento(consulta).split(/\s+/).filter(Boolean);
  if (termos.length === 0) return [];

  return produtos.filter((p) => {
    const texto = radicais([p.name, p.category, ...(p.colors ?? [])].join(' '));
    const codigo = p.code ? chaveDoCodigo(p.code) : '';

    return termos.every((termo) => {
      if (TAMANHO.test(termo)) return temTamanho(p, termo);
      if (texto.includes(radicais(termo))) return true;
      const chave = chaveDoCodigo(termo);
      return chave.length >= 2 && codigo.includes(chave);
    });
  });
}

export function rotuloDeEstoque(saldo: number): string {
  if (saldo <= 0) return 'esgotado';
  if (saldo === 1) return 'última unidade';
  return `${saldo} disponíveis`;
}
