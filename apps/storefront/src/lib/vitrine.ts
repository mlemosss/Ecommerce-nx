/**
 * A vitrine da home é de uma loja feminina. Peça masculina continua em
 * /produtos; o cadastro não tem campo de gênero, então vale o texto.
 */
export function paraVitrine<T extends { name: string; description: string }>(pecas: T[]): T[] {
  return pecas.filter((p) => !/masculin/i.test(`${p.name} ${p.description}`));
}

/** A cor, quando a peça só existe em uma: é o que separa duas "Legging Runner". */
export function corUnica(cores: string[]): string | null {
  const unicas = new Map(cores.map((c) => [c.trim().toLowerCase(), c.trim()]));
  return unicas.size === 1 ? [...unicas.values()][0] : null;
}
