// Parte pura do scripts/numerar-codigos.mjs: recebe a lista de produtos e
// devolve o plano (quem ganha qual código, quem fica como está). Não fala com
// o banco, para poder ser testada sem DATABASE_URL nenhuma — o script que
// grava em produção só executa o que esta função decidiu.

export const PREFIXO = 'NX';

/** Mesmo formato que o admin aceita (product-code.ts). */
const FORMATO = /^[A-Z0-9-]{1,20}$/;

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

/**
 * Cópia exata do chaveDoCodigo de apps/storefront/src/lib/mala-busca.ts: a
 * forma em que a cliente compara o que digitou na /mala (sem acento, sem nada
 * que não seja letra ou número, letra O vira zero).
 *
 * É esta chave, e não a canônica, que decide se dois códigos colidem para quem
 * está com a etiqueta na mão: `NX014`, `NX-O14` e `NX-014` são o mesmo código
 * na /mala. Se a regra de lá mudar, esta tem de mudar junto.
 */
export function chaveDoCodigo(texto) {
  return String(texto ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]/g, '')
    .replace(/o/g, '0');
}

// A série é reconhecida pela chave, não pela grafia: assim `NX014` e `NX-O14`
// contam como 14 e empurram a numeração para depois deles.
const CHAVE_PREFIXO = chaveDoCodigo(PREFIXO);
const NUMERADO = new RegExp(`^${CHAVE_PREFIXO}(\\d+)$`);

function formatar(n) {
  // Três dígitos para a etiqueta ficar com cara de série (NX-001); passando
  // de 999 cresce para NX-1000 em vez de cortar ou dar a volta.
  return `${PREFIXO}-${String(n).padStart(3, '0')}`;
}

const rotulo = (p) => `"${p.code}" (${p.id}, ${p.name})`;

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

  // Duas travas: a canônica é a do índice único do banco; a chave é a da
  // cliente na /mala. Um código novo precisa estar livre nas duas.
  const usados = new Set();
  const chaves = new Map(); // chave da cliente -> primeiro produto mantido com ela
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
    // O que estiver estranho vira aviso para a dona conferir à mão.
    mantidos.push({ id: p.id, name: p.name, code: p.code });
    usados.add(code);

    if (!FORMATO.test(code)) {
      avisos.push(`O código ${rotulo(p)} não pode ser digitado no admin; confira a etiqueta.`);
    }

    const chave = chaveDoCodigo(code);
    if (!chave) {
      avisos.push(`O código ${rotulo(p)} não tem letra nem número; a cliente não acha a peça na /mala.`);
      continue;
    }
    const outro = chaves.get(chave);
    if (outro) {
      avisos.push(
        `Os códigos ${rotulo(outro)} e ${rotulo(p)} são o mesmo para a cliente na /mala; confira à mão.`
      );
    } else {
      chaves.set(chave, p);
    }

    const r = NUMERADO.exec(chave);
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
    while (usados.has(code) || chaves.has(chaveDoCodigo(code))) code = formatar(proximo++);
    usados.add(code);
    chaves.set(chaveDoCodigo(code), { id: p.id, name: p.name, code });
    atribuir.push({ id: p.id, name: p.name, code, codigoAtual: p.code ?? null });
  }

  return { atribuir, mantidos, maior, avisos };
}

/**
 * Tira de um texto de erro tudo que identifica o banco: a URL inteira, a
 * senha, o usuário e o host (crus e decodificados). O Prisma cita o host em
 * "Can't reach database server at ..."; isso vai parar em print de tela.
 * Pedaços curtos demais (menos de 3 letras) não são trocados, para não
 * picotar a mensagem inteira por causa de um usuário "a".
 */
export function mascararSegredos(texto, url) {
  let saida = String(texto);
  const trocar = (pedaco, marca) => {
    if (pedaco && pedaco.length >= 3) saida = saida.split(pedaco).join(marca);
  };
  trocar(url, '<DATABASE_URL>');
  let u = null;
  try {
    u = new URL(url);
  } catch {
    return saida;
  }
  const decod = (s) => {
    try {
      return decodeURIComponent(s);
    } catch {
      return s;
    }
  };
  for (const s of [u.password, decod(u.password)]) trocar(s, '<senha>');
  for (const s of [u.username, decod(u.username)]) trocar(s, '<usuario>');
  trocar(u.hostname, '<host>');
  return saida;
}

/**
 * As linhas que o script imprime para um plano. Fica aqui, e não no script,
 * para a saída da simulação poder ser conferida com dados de mentira.
 */
export function linhasDoPlano(plano, total) {
  const linhas = [
    `${total} produtos; ${plano.atribuir.length} a atribuir; ${plano.mantidos.length} mantidos; ` +
      `último usado: ${plano.maior ? formatar(plano.maior) : 'nenhum'}`,
    '',
  ];
  for (const m of plano.mantidos) linhas.push(`mantido   ${m.code.padEnd(12)} ${m.id}  ${m.name}`);
  for (const a of plano.atribuir) linhas.push(`atribuir  ${a.code.padEnd(12)} ${a.id}  ${a.name}`);
  for (const aviso of plano.avisos) linhas.push(`AVISO: ${aviso}`);
  return linhas;
}
