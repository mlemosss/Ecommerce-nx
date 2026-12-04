/**
 * Uma linha de CSV. Célula que começa com = + - @ ganha um apóstrofo: aberta no
 * Excel, viraria fórmula (e e-mail vem de formulário público).
 */
export function linhaCsv(celulas: string[]): string {
  return celulas
    .map((c) => {
      const segura = /^[=+\-@]/.test(c) ? `'${c}` : c;
      return /[",\n']/.test(segura) ? `"${segura.replace(/"/g, '""')}"` : segura;
    })
    .join(',');
}
