'use client';

import { usePathname } from 'next/navigation';

/**
 * Esconde faixa e rodapé promocionais em /mala: quem escaneou o QR da carta
 * está com a peça na mão e quer a tela enxuta. O cabeçalho (logo e carrinho)
 * continua.
 */
export function OcultarNaMala({ children }: { children: React.ReactNode }) {
  const caminho = usePathname();
  if (caminho === '/mala' || caminho?.startsWith('/mala/')) return null;
  return <>{children}</>;
}

/** O inverso: só aparece em /mala. */
export function SoNaMala({ children }: { children: React.ReactNode }) {
  const caminho = usePathname();
  if (caminho === '/mala' || caminho?.startsWith('/mala/')) return <>{children}</>;
  return null;
}
