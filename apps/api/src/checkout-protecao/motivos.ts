/** Por que um pedido foi separado para revisão. O código vai para o banco. */
export const MOTIVOS = {
  recusas_recentes: 'Houve cartões recusados desta pessoa ou desta conexão pouco antes da compra.',
  varias_pessoas: 'Várias pessoas diferentes tentaram pagar com cartão pela mesma conexão.',
  onda_de_recusas: 'A loja estava recebendo muitas recusas de cartão na hora da compra.',
  captcha_indisponivel: 'A verificação anti-robô estava fora do ar na hora da compra.',
  limite_indisponivel: 'A contagem de tentativas falhou na hora da compra.',
  sem_3ds: 'Não foi possível pedir a confirmação do banco (3D Secure) nesta compra.',
  valor_diferente: 'O valor pago no Asaas é menor que o total do pedido.',
  pagamento_devolvido: 'O Asaas mostra estorno ou contestação neste pagamento.',
  pagamento_nao_confirmado: 'O Asaas não confirma o pagamento deste pedido.',
} as const;

export type Motivo = keyof typeof MOTIVOS;

export function descreverMotivos(motivos: string[]): string[] {
  return motivos.map((m) => MOTIVOS[m as Motivo] ?? m);
}
