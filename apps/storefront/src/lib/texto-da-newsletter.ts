/**
 * Título e frase da seção de newsletter da home.
 *
 * Com cupom válido, o título sai do percentual do próprio cupom: o título das
 * Configurações tem "10%" escrito à mão, e prometia 10% com um cupom de 15%
 * (ou de 5%). Sem cupom, texto neutro, sem promessa de desconto.
 */
export function textoDaNewsletter(
  percent: number,
  settings: { newsletterSubtitle: string }
): { titulo: string; frase: string } {
  if (percent > 0) {
    return { titulo: `Ganhe ${percent}% na primeira compra`, frase: settings.newsletterSubtitle };
  }
  return { titulo: 'Novidades em primeira mão', frase: 'Lançamentos e reposições direto no seu e-mail.' };
}
