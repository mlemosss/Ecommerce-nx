import { Logger } from '@nestjs/common';

/**
 * Os números da proteção do checkout.
 *
 * O repositório é público, então estes são só os valores de partida: a variável
 * `CHECKOUT_LIMITES`, na Vercel, troca qualquer um deles sem mexer no código.
 * É um JSON com só o que muda: `{"recusasPorPessoa": 3}`.
 */
export interface LimitesDoCheckout {
  /** A janela, em minutos, em que tentativas e recusas são contadas. */
  janelaMin: number;
  /** Tentativas no cartão da mesma pessoa (e-mail ou CPF) por janela. */
  cartaoPorPessoa: number;
  /**
   * Tentativas no cartão da mesma conexão por janela. Mais folgado que o da
   * pessoa: operadora de celular põe muita gente atrás do mesmo endereço.
   */
  cartaoPorConexao: number;
  /** Pedidos, em qualquer forma de pagamento, da mesma conexão por janela. */
  pedidosPorConexao: number;
  /** Recusas da mesma pessoa que disparam o bloqueio. */
  recusasPorPessoa: number;
  /** Recusas da mesma conexão que disparam o bloqueio. */
  recusasPorConexao: number;
  /** Quanto dura o bloqueio, em minutos. Vale só para o cartão. */
  bloqueioMin: number;
  /** Recusas na loja inteira, por janela, que avisam a equipe. */
  recusasParaAlerta: number;
  /** Intervalo mínimo entre dois avisos iguais, em minutos. */
  intervaloDoAlertaMin: number;
  /** Recusas anteriores da pessoa ou da conexão que mandam a compra para revisão. */
  recusasParaRevisao: number;
  /**
   * Recusas na loja inteira que mandam as próximas compras no cartão para revisão.
   * Acima de `recusasPorConexao`: uma conexão sozinha não enche a fila de todo mundo.
   */
  recusasDaLojaParaRevisao: number;
  /** Pessoas diferentes tentando cartão na mesma conexão que mandam para revisão. */
  pessoasPorConexaoParaRevisao: number;
}

export const LIMITES_PADRAO: LimitesDoCheckout = {
  janelaMin: 30,
  cartaoPorPessoa: 6,
  cartaoPorConexao: 15,
  pedidosPorConexao: 30,
  recusasPorPessoa: 4,
  recusasPorConexao: 8,
  bloqueioMin: 60,
  recusasParaAlerta: 5,
  intervaloDoAlertaMin: 60,
  recusasParaRevisao: 2,
  recusasDaLojaParaRevisao: 12,
  pessoasPorConexaoParaRevisao: 4,
};

const logger = new Logger('LimitesDoCheckout');

/**
 * Valor inválido na variável não pode fechar o checkout: zero ou texto no lugar
 * de número recusaria toda compra. O que não for inteiro positivo é ignorado.
 */
export function lerLimites(
  cru: string | undefined = process.env.CHECKOUT_LIMITES
): LimitesDoCheckout {
  if (!cru?.trim()) return LIMITES_PADRAO;
  let informado: unknown;
  try {
    informado = JSON.parse(cru);
  } catch {
    logger.error('CHECKOUT_LIMITES não é um JSON válido: valem os limites padrão.');
    return LIMITES_PADRAO;
  }
  if (typeof informado !== 'object' || informado === null) return LIMITES_PADRAO;

  const limites = { ...LIMITES_PADRAO };
  for (const chave of Object.keys(LIMITES_PADRAO) as (keyof LimitesDoCheckout)[]) {
    const valor = (informado as Record<string, unknown>)[chave];
    if (valor === undefined) continue;
    if (Number.isInteger(valor) && (valor as number) > 0) limites[chave] = valor as number;
    else logger.error(`CHECKOUT_LIMITES: "${chave}" inválido, vale o padrão.`);
  }
  return limites;
}
