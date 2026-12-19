import type { Metadata } from 'next';
import { MalaClient } from './mala-client';

export const metadata: Metadata = {
  title: 'Sua mala de provas | NO EXCUSE',
  description: 'Fique com o que serviu, veja o estoque e peça outro tamanho.',
  // Página para quem escaneou o QR da carta, não para o Google.
  robots: { index: false, follow: false },
};

export default function MalaPage() {
  return <MalaClient />;
}
