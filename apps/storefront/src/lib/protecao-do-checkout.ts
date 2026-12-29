const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3333/api';

/** O que está ligado no checkout. A API decide; a página só mostra. */
export interface ConfigDoCheckout {
  /** Chave pública da verificação anti-robô. Nula = desligada. */
  captchaSiteKey: string | null;
  /** O banco pode pedir confirmação da compra (3D Secure). */
  tresDS: boolean;
}

export const TUDO_DESLIGADO: ConfigDoCheckout = { captchaSiteKey: null, tresDS: false };

/**
 * `null` quando não deu para saber: a página fica com o que já tinha, e no começo
 * isso é tudo desligado. Se a API exigir algo mesmo assim, ela recusa com `codigo`
 * e a página pergunta de novo.
 */
export async function buscarConfigDoCheckout(): Promise<ConfigDoCheckout | null> {
  try {
    const res = await fetch(`${API_URL}/checkout/config`, { cache: 'no-store' });
    if (!res.ok) return null;
    const corpo = await res.json();
    return {
      captchaSiteKey: typeof corpo?.captchaSiteKey === 'string' ? corpo.captchaSiteKey : null,
      tresDS: corpo?.tresDS === true,
    };
  } catch {
    return null;
  }
}

export interface DadosDoAparelho {
  colorDepth: number;
  screenHeight: number;
  screenWidth: number;
  timeZoneOffset: number;
  language: string;
  userAgent: string;
}

/**
 * O que o banco olha para decidir se pede confirmação.
 *
 * O fuso vai em horas inteiras e com sinal (UTC-3 é -3), e o navegador o
 * devolve em minutos e ao contrário. Fuso com fração não é aceito pelo Asaas, e
 * arredondar mentiria sobre o aparelho: nesse caso não se manda nada.
 */
export function dadosDoAparelho(): DadosDoAparelho | undefined {
  // `|| 0`: em UTC a conta dá -0.
  const timeZoneOffset = -new Date().getTimezoneOffset() / 60 || 0;
  if (!Number.isInteger(timeZoneOffset)) return undefined;
  return {
    colorDepth: window.screen.colorDepth,
    screenHeight: Math.round(window.screen.height),
    screenWidth: Math.round(window.screen.width),
    timeZoneOffset,
    language: navigator.language,
    userAgent: navigator.userAgent.slice(0, 500),
  };
}

/** Só segue para fora da loja por HTTPS: o endereço vem do banco, pela API. */
export function enderecoDoBanco(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).protocol === 'https:' ? url : null;
  } catch {
    return null;
  }
}

const ESPERANDO = 'no-excuse:esperando-banco';

/** Guarda qual compra foi ao banco, para a volta saber de quem é o carrinho. */
export function esperarBanco(orderId: string): void {
  try {
    window.localStorage.setItem(ESPERANDO, orderId);
  } catch {
    // Navegação privada: o carrinho fica cheio depois da compra, e só isso.
  }
}

/** A compra que ainda espera o banco, para a próxima dizer qual ela substitui. */
export function pedidoNoBanco(): string | undefined {
  try {
    return window.localStorage.getItem(ESPERANDO) ?? undefined;
  } catch {
    return undefined;
  }
}

export function esquecerBanco(): void {
  try {
    window.localStorage.removeItem(ESPERANDO);
  } catch {
    // nada guardado
  }
}

/**
 * Esta é a compra que saiu daqui para o banco? Responde "sim" uma vez só: abrir a
 * mesma página dias depois não pode apagar o carrinho novo.
 */
export function voltouDaEspera(orderId: string | null): boolean {
  try {
    if (!orderId || window.localStorage.getItem(ESPERANDO) !== orderId) return false;
    esquecerBanco();
    return true;
  } catch {
    return false;
  }
}
