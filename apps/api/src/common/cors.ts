/**
 * Quem pode chamar a API a partir de um navegador.
 *
 * Era `enableCors()` sem argumento: qualquer site. Hoje isso não deixa outro
 * site agir em nome de ninguém, porque nenhum login usa cookie (admin e
 * cliente mandam token no cabeçalho, que outro site não consegue ler). A lista
 * existe para o dia em que alguém puser um cookie de sessão — aí CORS aberto
 * vira porta aberta, e ninguém vai lembrar de fechar.
 *
 * Chamada sem `Origin` (cron, webhook do Asaas, Commerce Manager buscando o
 * feed, servidor do Next) não é afetada: CORS é regra do navegador.
 */
const ORIGENS_FIXAS = new Set(['https://www.noexcusenx.com.br', 'https://noexcusenx.com.br']);

/** Os três projetos na Vercel, com ou sem sufixo de preview (`-git-<branch>-<time>`). */
const VERCEL = /^https:\/\/(no-excuse-storefront|ecommerce-nx-admin-j76r|noexcuse-api)(-[a-z0-9-]+)?\.vercel\.app$/;

const LOCALHOST = /^http:\/\/localhost:\d+$/;

export function origemPermitida(
  origem: string | undefined,
  extras: string = process.env.CORS_EXTRA_ORIGINS ?? ''
): boolean {
  if (!origem) return true;
  if (ORIGENS_FIXAS.has(origem) || VERCEL.test(origem) || LOCALHOST.test(origem)) return true;
  return extras
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .includes(origem);
}
