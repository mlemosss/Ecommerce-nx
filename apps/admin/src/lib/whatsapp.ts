/**
 * O número no formato que o `wa.me` espera: só dígitos, com código do país.
 *
 * A regra antiga era "começa com 55, então já tem código do país". Ela acerta
 * na maioria e erra num lugar específico: **55 também é o DDD do Rio Grande do
 * Sul** — Santa Maria, Uruguaiana, Santo Ângelo. O celular (55) 99999-9999 tem
 * dígitos `55999999999`, começa com 55, e era mandado ao WhatsApp como se o
 * código do país já estivesse ali. O que chegava era "+55 9 9999-9999": nove
 * dígitos depois do país, número que não existe. O link abria no WhatsApp com
 * "número inválido" e a lojista não tinha como saber por quê — todos os outros
 * números funcionavam.
 *
 * O que distingue os dois casos não é o prefixo, é o COMPRIMENTO:
 *
 * - 10 dígitos → DDD + fixo de 8 (`11 3333-4444`)
 * - 11 dígitos → DDD + celular de 9 (`11 99999-8888`, e também `55 99999-8888`)
 * - 12 dígitos → 55 + DDD + fixo de 8
 * - 13 dígitos → 55 + DDD + celular de 9
 *
 * Então: 10 ou 11 dígitos é número local e recebe o 55 na frente, SEMPRE, mesmo
 * que comece com 55. Com 12 ou 13 dígitos começando com 55, o código do país já
 * está lá. Qualquer outro comprimento não é telefone brasileiro que dê para
 * montar, e devolver `null` é melhor que montar um link que abre errado.
 *
 * @returns os dígitos prontos para `wa.me/<numero>`, ou `null` se não der
 */
export function numeroWhatsApp(telefone: string | null | undefined): string | null {
  const digitos = (telefone ?? '').replace(/\D/g, '');

  // Número local: ganha o código do país. O caso do DDD 55 cai aqui.
  if (digitos.length === 10 || digitos.length === 11) return `55${digitos}`;

  // Já internacional, com o 55 na frente.
  if ((digitos.length === 12 || digitos.length === 13) && digitos.startsWith('55')) {
    return digitos;
  }

  return null;
}

/**
 * Link do WhatsApp com a mensagem já escrita, ou `null` quando o número não dá.
 *
 * `null` e não string vazia: `wa.me/?text=...` é um link que ABRE, mostra a
 * mensagem e pede para a lojista escolher o contato na mão — parece que
 * funcionou. Quem chama precisa poder esconder o botão.
 */
export function linkDeWhatsApp(telefone: string | null | undefined, texto: string): string | null {
  const numero = numeroWhatsApp(telefone);
  if (!numero) return null;
  return `https://wa.me/${numero}?text=${encodeURIComponent(texto)}`;
}
