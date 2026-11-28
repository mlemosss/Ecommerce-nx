/**
 * O IP de quem chamou — o da pessoa, não o do proxy.
 *
 * A API roda como função na Vercel, atrás da borda dela, e `trust proxy` não
 * está ligado (`configure-app.ts`). `req.ip` seria o endereço da borda: o MESMO
 * para todo visitante do mundo.
 *
 * Isso importa muito para qualquer limite por IP. Com o IP do proxy, o balde
 * vira um só para a loja inteira: numa tarde de campanha, a sexta cliente a
 * tentar o checkout levaria "muitas tentativas" por causa das cinco anteriores,
 * e a lojista veria "ninguém consegue comprar" sem nenhum erro no log. O limite
 * erraria contra quem compra e nunca contra quem ataca — quem ataca tem um IP
 * só e não se incomoda com o balde comum.
 *
 * A Vercel põe o endereço do cliente na primeira posição do `x-forwarded-for`.
 * O cabeçalho é falsificável por quem chama, mas a borda o reescreve antes de
 * chegar aqui, então o que se lê é o que ela viu.
 *
 * Três lugares já faziam esta extração na mão (login de cliente, criação de
 * pedido para o Asaas e o limite por IP); esta é a versão única.
 */
export function ipDoCliente(request: {
  ip?: string;
  headers?: Record<string, string | string[] | undefined>;
}): string {
  const encaminhado = request.headers?.['x-forwarded-for'];
  const primeiro = (Array.isArray(encaminhado) ? encaminhado[0] : encaminhado)
    ?.split(',')[0]
    ?.trim();
  if (primeiro) return primeiro;

  const real = request.headers?.['x-real-ip'];
  const umSoReal = Array.isArray(real) ? real[0] : real;
  if (umSoReal) return umSoReal;

  // Fora da Vercel (local, teste) o Express resolve sozinho.
  return request.ip || 'desconhecido';
}
