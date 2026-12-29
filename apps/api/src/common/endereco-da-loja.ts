/** Domínio canônico da loja — o mesmo que o storefront declara na tag `canonical`. */
const CANONICAL_STOREFRONT_URL = 'https://www.noexcusenx.com.br';

/**
 * O endereço público da loja, sem barra no fim.
 *
 * Host `.vercel.app` cai no domínio canônico. `STOREFRONT_URL` na produção
 * ainda aponta para `no-excuse-storefront.vercel.app`, e todo link de e-mail
 * saía por lá — um endereço que não é o da marca e que a própria loja declara
 * como não-canônico. Trocar a variável na Vercel continua sendo o certo.
 */
export function enderecoDaLoja(): string {
  const configured = (process.env.STOREFRONT_URL || CANONICAL_STOREFRONT_URL).replace(/\/$/, '');
  return /(^|\/\/)([^/]*\.)?vercel\.app$/i.test(configured) ? CANONICAL_STOREFRONT_URL : configured;
}
