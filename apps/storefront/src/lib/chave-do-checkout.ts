/**
 * Identifica a compra que está sendo enviada. Tentar de novo a MESMA compra
 * (a conexão caiu, a tela foi recarregada) leva a mesma chave, e a API devolve
 * o pedido que já existe em vez de criar outro e cobrar de novo.
 */
const ONDE = 'no-excuse:checkout';
const VALIDADE_MS = 30 * 60 * 1000;

interface Compra {
  customerEmail: string;
  customerDocument: string;
  paymentMethod: string;
  zipCode: string;
  number: string;
  pickup?: boolean;
  couponCode?: string;
  shippingServiceId?: string;
  items: { productId?: string; size?: string; color?: string; quantity: number }[];
}

interface Guardada {
  chave: string;
  assinatura: string;
  em: number;
}

// Navegação privada pode recusar o armazenamento: a memória cobre a aba aberta.
let naMemoria: Guardada | null = null;

function ler(): Guardada | null {
  try {
    return JSON.parse(window.localStorage.getItem(ONDE) ?? 'null');
  } catch {
    return naMemoria;
  }
}

function novaChave(): string {
  const aleatorio = () => Math.random().toString(36).slice(2, 12);
  return (
    window.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${aleatorio()}-${aleatorio()}`
  );
}

export function chaveDoCheckout(compra: Compra, agora = Date.now()): string {
  // Só o que a cliente escolheu. Preço e frete podem ser recalculados entre uma
  // tentativa e outra sem que a compra tenha mudado.
  const assinatura = JSON.stringify([
    compra.customerEmail.trim().toLowerCase(),
    compra.customerDocument.replace(/\D/g, ''),
    compra.paymentMethod,
    compra.pickup ? 'retirada' : [compra.zipCode.replace(/\D/g, ''), compra.number.trim()],
    compra.couponCode ?? '',
    compra.shippingServiceId ?? '',
    compra.items.map((i) => [i.productId, i.size, i.color, i.quantity]),
  ]);

  const anterior = ler();
  if (anterior?.assinatura === assinatura && agora - anterior.em < VALIDADE_MS) {
    return anterior.chave;
  }

  naMemoria = { chave: novaChave(), assinatura, em: agora };
  try {
    window.localStorage.setItem(ONDE, JSON.stringify(naMemoria));
  } catch {
    // fica só na memória
  }
  return naMemoria.chave;
}

export function esquecerChaveDoCheckout(): void {
  naMemoria = null;
  try {
    window.localStorage.removeItem(ONDE);
  } catch {
    // nada guardado
  }
}
