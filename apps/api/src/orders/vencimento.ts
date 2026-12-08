/**
 * Data de vencimento da cobrança, no calendário de Brasília.
 *
 * O checkout promete "3 dias úteis" para o boleto e o código contava dias
 * corridos: boleto gerado na sexta vencia na segunda, e o pedido era cancelado
 * antes de a cliente conseguir pagar. Feriado não é considerado.
 */
export function vencimentoDaCobranca(
  forma: 'pix' | 'cartao' | 'boleto' | 'indefinido',
  agora = new Date(),
  dias = 3
): string {
  const hoje = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(agora);
  const data = new Date(`${hoje}T00:00:00.000Z`);
  const soDiaUtil = forma === 'boleto';

  for (let contados = 0; contados < dias; ) {
    data.setUTCDate(data.getUTCDate() + 1);
    const fimDeSemana = data.getUTCDay() === 0 || data.getUTCDay() === 6;
    if (!soDiaUtil || !fimDeSemana) contados += 1;
  }

  return data.toISOString().slice(0, 10);
}
