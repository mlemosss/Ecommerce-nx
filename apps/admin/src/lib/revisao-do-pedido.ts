import type { Order } from './types';

/** O que a lojista lê para cada motivo gravado pela API (`motivos.ts`). */
const MOTIVOS: Record<string, string> = {
  recusas_recentes: 'Houve cartões recusados desta pessoa ou desta conexão pouco antes da compra.',
  varias_pessoas: 'Várias pessoas diferentes tentaram pagar com cartão pela mesma conexão.',
  onda_de_recusas: 'A loja estava recebendo muitas recusas de cartão na hora da compra.',
  captcha_indisponivel: 'A verificação anti-robô estava fora do ar na hora da compra.',
  limite_indisponivel: 'A contagem de tentativas falhou na hora da compra.',
  sem_3ds: 'Não foi possível pedir a confirmação do banco nesta compra.',
  valor_diferente: 'O valor pago no Asaas é menor que o total do pedido.',
  pagamento_devolvido: 'O Asaas mostra estorno ou contestação neste pagamento.',
  pagamento_nao_confirmado: 'O Asaas não confirma o pagamento deste pedido.',
};

type Revisao = Pick<Order, 'reviewStatus' | 'reviewReasons' | 'status'>;

/** Só o pago pode ser postado: nos outros não há o que revisar. */
export function precisaDeRevisao(pedido: Revisao): boolean {
  return pedido.reviewStatus === 'pendente' && pedido.status === 'pago';
}

/** Motivo que a tela não conhece aparece mesmo assim: sumir seria pior. */
export function motivosDaRevisao(pedido: Pick<Order, 'reviewReasons'>): string[] {
  return (pedido.reviewReasons ?? []).map((m) => MOTIVOS[m] ?? m);
}
