import { linkDePagamentoSeguro } from './link-de-pagamento';

/**
 * A tela de pedido confirmado punha `?pagamento=` direto no botão "Pagar
 * agora". Um link forjado no domínio da loja mandava a cliente para uma
 * página falsa de pagamento.
 */
describe('linkDePagamentoSeguro', () => {
  it('aceita fatura do Asaas (produção e sandbox)', () => {
    expect(linkDePagamentoSeguro('https://www.asaas.com/i/abc123')).toBe('https://www.asaas.com/i/abc123');
    expect(linkDePagamentoSeguro('https://sandbox.asaas.com/i/abc123')).toBe('https://sandbox.asaas.com/i/abc123');
  });

  it('recusa qualquer outro endereço', () => {
    expect(linkDePagamentoSeguro('https://golpe.example/pagar')).toBeNull();
    expect(linkDePagamentoSeguro('https://asaas.com.golpe.example/i/1')).toBeNull();
    expect(linkDePagamentoSeguro('http://www.asaas.com/i/1')).toBeNull();
    expect(linkDePagamentoSeguro('javascript:alert(1)')).toBeNull();
    expect(linkDePagamentoSeguro('/relativo')).toBeNull();
    expect(linkDePagamentoSeguro(null)).toBeNull();
  });
});
