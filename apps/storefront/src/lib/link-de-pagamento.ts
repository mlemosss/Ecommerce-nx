/**
 * Só deixa virar botão "Pagar agora" um link de fatura do Asaas.
 *
 * O link chega pela URL da tela de confirmação (`?pagamento=`), e qualquer
 * pessoa pode montar essa URL no domínio da loja. Sem a checagem, um link
 * forjado mandava a cliente pagar numa página falsa.
 */
export function linkDePagamentoSeguro(url: string | null): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:') return null;
    if (u.hostname !== 'asaas.com' && !u.hostname.endsWith('.asaas.com')) return null;
    return u.toString();
  } catch {
    return null;
  }
}
