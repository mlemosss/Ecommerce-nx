export function formatPrice(value: number): string {
  return value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

export function formatDate(value: string | Date): string {
  const date = typeof value === 'string' ? new Date(value) : value;
  return date.toLocaleDateString('pt-BR');
}

/**
 * Despesa e pagamento avulso são datados por dia, gravado como 00:00 UTC.
 * Convertido para o fuso do aparelho, o dia 1º aparecia como dia 30.
 */
export function formatDia(value: string | Date): string {
  return new Date(value).toLocaleDateString('pt-BR', { timeZone: 'UTC' });
}

/** "AAAA-MM-DD" de hoje na loja: depois das 21h o UTC já é amanhã. */
export function hojeNaLoja(agora = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(agora);
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/);
  return ((parts[0]?.[0] ?? '') + (parts[1]?.[0] ?? '')).toUpperCase();
}
