import { createHmac } from 'crypto';
import { isIP } from 'net';

/**
 * Quem está comprando, em códigos que não voltam ao dado original.
 *
 * Contar tentativas não exige saber de quem são, só se são da mesma pessoa. O
 * HMAC usa o segredo da API: sem ele, um SHA-256 puro de CPF se desfaz testando
 * os números possíveis.
 */
export interface IdentidadeEmCodigo {
  emailHash: string | null;
  documentHash: string | null;
  ipHash: string | null;
}

function codigo(tipo: string, valor: string | null): string | null {
  const segredo = process.env.JWT_SECRET;
  if (!valor || !segredo) return null;
  return createHmac('sha256', segredo)
    .update(`checkout|${tipo}|${valor}`)
    .digest('hex')
    .slice(0, 32);
}

/** `Ana+teste@Gmail.com` e `ana@gmail.com` são a mesma caixa. */
export function emailNormalizado(email: string | undefined): string | null {
  const [caixa, dominio] = (email ?? '').trim().toLowerCase().split('@');
  if (!caixa || !dominio) return null;
  const semSufixo = caixa.split('+')[0];
  const gmail = dominio === 'gmail.com' || dominio === 'googlemail.com';
  return `${gmail ? semSufixo.replace(/\./g, '') : semSufixo}@${gmail ? 'gmail.com' : dominio}`;
}

/**
 * IPv6 conta pelo bloco /64: é o que uma casa ou um celular recebe inteiro, e
 * trocar de endereço dentro dele custa nada.
 */
export function conexaoNormalizada(ip: string | undefined): string | null {
  const limpo = (ip ?? '').trim().replace(/^::ffff:(?=\d+\.)/i, '');
  const versao = isIP(limpo);
  if (versao === 4) return limpo;
  if (versao !== 6) return null;

  const [antes, depois] = limpo.toLowerCase().split('%')[0].split('::');
  const inicio = antes ? antes.split(':') : [];
  const fim = depois ? depois.split(':') : [];
  const zeros = limpo.includes('::')
    ? Array(Math.max(0, 8 - inicio.length - fim.length)).fill('0')
    : [];
  return [...inicio, ...zeros, ...fim]
    .slice(0, 4)
    .map((parte) => parte.replace(/^0+(?=.)/, ''))
    .join(':');
}

export function identificar(comprador: {
  email?: string;
  documento?: string;
  ip?: string;
}): IdentidadeEmCodigo {
  return {
    emailHash: codigo('email', emailNormalizado(comprador.email)),
    documentHash: codigo('documento', (comprador.documento ?? '').replace(/\D/g, '') || null),
    ipHash: codigo('conexao', conexaoNormalizada(comprador.ip)),
  };
}
