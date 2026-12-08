/** Minúsculas e sem acento, para "macacao" achar "Macacão". */
function semAcento(texto: string): string {
  return texto.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
}

export function combinaComBusca(campos: string[], busca: string): boolean {
  const termo = semAcento(busca.trim());
  if (!termo) return false;
  return campos.some((campo) => semAcento(campo).includes(termo));
}
