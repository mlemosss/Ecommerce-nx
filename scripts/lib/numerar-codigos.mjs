// Parte pura do scripts/numerar-codigos.mjs: recebe a lista de produtos e
// devolve o plano (quem ganha qual código, quem fica como está). Não fala com
// o banco, para poder ser testada sem DATABASE_URL nenhuma — o script que
// grava em produção só executa o que esta função decidiu.

export const PREFIXO = 'NX';
const NUMERADO = new RegExp(`^${PREFIXO}-(\\d+)$`);

/**
 * Mesma forma canônica do apps/api/src/products/product-code.ts
 * (parseProductCode): maiúsculas, espaços viram hífen, vazio é "sem código".
 *
 * Repetida aqui porque um .mjs rodado com node puro não importa o .ts da API.
 * Se a regra de lá mudar, esta tem de mudar junto — é ela que decide se
 * `nx 014` e `NX-014` são o mesmo código impresso.
 */
export function canonico(bruto) {
  const texto = (bruto ?? '').trim().toUpperCase().replace(/\s+/g, '-');
  return texto || null;
}

function formatar(n) {
  // Três dígitos para a etiqueta ficar com cara de série (NX-001); passando
  // de 999 cresce para NX-1000 em vez de cortar ou dar a volta.
  return `${PREFIXO}-${String(n).padStart(3, '0')}`;
}

/**
 * @param {{ id: string, name: string, code: string | null, createdAt: Date | string }[]} produtos
 * @returns {{
 *   atribuir: { id: string, name: string, code: string, codigoAtual: string | null }[],
 *   mantidos: { id: string, name: string, code: string }[],
 *   maior: number,
 *   avisos: string[],
 * }}
 */
export function planejarCodigos(produtos) {
  // Ordem estável: data de criação e, no empate, o id. Sem o desempate, dois
  // produtos importados no mesmo instante podiam trocar de número entre a
  // simulação e o --aplicar, e a lista conferida não seria a gravada.
  const ordenados = [...produtos].sort((a, b) => {
    const d = new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
    if (d !== 0) return d;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });

  const usados = new Map(); // forma canônica -> id de quem já usa
  const avisos = [];
  const mantidos = [];
  const semCodigo = [];
  let maior = 0;

  for (const p of ordenados) {
    const code = canonico(p.code);
    if (!code) {
      semCodigo.push(p);
      continue;
    }
    // Quem já tem código fica com ele, mesmo fora do padrão NX: pode estar
    // numa etiqueta impressa, e trocar o código quebraria a busca da cliente.
    mantidos.push({ id: p.id, name: p.name, code: p.code });
    if (usados.has(code)) {
      avisos.push(`Código ${code} aparece em mais de um produto (${usados.get(code)} e ${p.id}); confira à mão.`);
    } else {
      usados.set(code, p.id);
    }
    const r = NUMERADO.exec(code);
    if (r) {
      const n = Number(r[1]);
      if (!Number.isSafeInteger(n)) {
        throw new Error(`O código ${code} tem um número grande demais para continuar a série; corrija-o antes.`);
      }
      maior = Math.max(maior, n);
    }
  }

  // Continua sempre do maior já usado, sem preencher buracos: um número
  // "vago" pode ser de uma peça apagada cuja etiqueta ainda circula.
  let proximo = maior + 1;
  const atribuir = [];
  for (const p of semCodigo) {
    let code = formatar(proximo++);
    while (usados.has(code)) code = formatar(proximo++);
    usados.set(code, p.id);
    atribuir.push({ id: p.id, name: p.name, code, codigoAtual: p.code ?? null });
  }

  return { atribuir, mantidos, maior, avisos };
}

/**
 * As linhas que o script imprime para um plano. Fica aqui, e não no script,
 * para a saída da simulação poder ser conferida com dados de mentira.
 */
export function linhasDoPlano(plano, total) {
  const linhas = [
    `${total} produtos; ${plano.atribuir.length} sem código; ${plano.mantidos.length} mantidos; ` +
      `último usado: ${plano.maior ? formatar(plano.maior) : 'nenhum'}`,
    '',
  ];
  for (const m of plano.mantidos) linhas.push(`mantido   ${m.code.padEnd(12)} ${m.id}  ${m.name}`);
  for (const a of plano.atribuir) linhas.push(`atribuir  ${a.code.padEnd(12)} ${a.id}  ${a.name}`);
  for (const aviso of plano.avisos) linhas.push(`AVISO: ${aviso}`);
  return linhas;
}
