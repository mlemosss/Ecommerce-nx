// Testes da parte pura do numerar-codigos (sem banco).
// Rodar: node --test scripts/lib/numerar-codigos.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canonico, chaveDoCodigo, linhasDoPlano, mascararSegredos, planejarCodigos } from './numerar-codigos.mjs';

const dia = (n) => new Date(Date.UTC(2026, 0, n));
const p = (id, code, n, extra = {}) => ({ id, name: `Peça ${id}`, code, createdAt: dia(n), ...extra });
const propostos = (plano) => plano.atribuir.map((a) => [a.id, a.code]);

test('canonico segue o parseProductCode: maiúsculas, espaço vira hífen, vazio é null', () => {
  assert.equal(canonico(' nx 014 '), 'NX-014');
  assert.equal(canonico('nx-7'), 'NX-7');
  assert.equal(canonico(''), null);
  assert.equal(canonico('   '), null);
  assert.equal(canonico(null), null);
  assert.equal(canonico(undefined), null);
});

test('lista vazia: nada a fazer', () => {
  const plano = planejarCodigos([]);
  assert.deepEqual(plano.atribuir, []);
  assert.deepEqual(plano.mantidos, []);
  assert.equal(plano.maior, 0);
});

test('todos já têm código: ninguém recebe código novo (idempotente)', () => {
  const plano = planejarCodigos([p('a', 'NX-001', 1), p('b', 'NX-002', 2)]);
  assert.deepEqual(plano.atribuir, []);
  assert.deepEqual(plano.mantidos.map((m) => m.id), ['a', 'b']);
  assert.equal(plano.maior, 2);
});

test('misto: continua depois do maior NX já usado, na ordem de criação', () => {
  const plano = planejarCodigos([
    p('c', null, 3),
    p('a', 'NX-001', 1),
    p('b', null, 2),
    p('d', 'NX-002', 4),
  ]);
  assert.deepEqual(propostos(plano), [['b', 'NX-003'], ['c', 'NX-004']]);
  assert.deepEqual(plano.mantidos.map((m) => m.id), ['a', 'd']);
});

test('código existente em minúsculas/com espaço conta no maior e não é reescrito', () => {
  const plano = planejarCodigos([p('a', 'nx 014', 1), p('b', null, 2)]);
  assert.deepEqual(propostos(plano), [['b', 'NX-015']]);
  assert.equal(plano.mantidos[0].code, 'nx 014');
});

test('buraco na numeração não é preenchido: sempre continua do maior', () => {
  // Preencher o NX-002 reaproveitaria um número que pode estar numa
  // etiqueta antiga impressa; continuar do maior nunca confunde.
  const plano = planejarCodigos([p('a', 'NX-001', 1), p('b', 'NX-007', 2), p('c', null, 3)]);
  assert.deepEqual(propostos(plano), [['c', 'NX-008']]);
});

test('códigos com outro prefixo são mantidos e não mexem na contagem do NX', () => {
  const plano = planejarCodigos([
    p('a', 'VESTIDO-99', 1),
    p('b', 'NX014A', 2),
    p('c', 'NX-', 3),
    p('d', null, 4),
  ]);
  assert.deepEqual(propostos(plano), [['d', 'NX-001']]);
  assert.equal(plano.mantidos.length, 3);
});

test('zeros à esquerda a mais contam pelo valor (NX-0010 é 10)', () => {
  const plano = planejarCodigos([p('a', 'NX-0010', 1), p('b', null, 2)]);
  assert.deepEqual(propostos(plano), [['b', 'NX-011']]);
});

test('mais de 999: passa de 3 para 4 dígitos sem cortar nem repetir', () => {
  const lista = [];
  for (let i = 1; i <= 1005; i++) lista.push(p(`p${String(i).padStart(5, '0')}`, null, 1));
  const plano = planejarCodigos(lista);
  const codes = plano.atribuir.map((a) => a.code);
  assert.equal(codes.length, 1005);
  assert.equal(new Set(codes).size, 1005);
  assert.equal(codes[0], 'NX-001');
  assert.equal(codes[998], 'NX-999');
  assert.equal(codes[999], 'NX-1000');
  assert.equal(codes[1004], 'NX-1005');
});

test('empate no createdAt é desempatado pelo id: duas simulações dão o mesmo plano', () => {
  const a = planejarCodigos([p('z', null, 1), p('m', null, 1), p('b', null, 1)]);
  const b = planejarCodigos([p('b', null, 1), p('z', null, 1), p('m', null, 1)]);
  assert.deepEqual(propostos(a), [['b', 'NX-001'], ['m', 'NX-002'], ['z', 'NX-003']]);
  assert.deepEqual(propostos(a), propostos(b));
});

test('aceita createdAt como texto ISO (como vem de um JSON)', () => {
  const plano = planejarCodigos([
    { id: 'b', name: 'B', code: null, createdAt: '2026-01-02T00:00:00.000Z' },
    { id: 'a', name: 'A', code: null, createdAt: '2026-01-01T00:00:00.000Z' },
  ]);
  assert.deepEqual(propostos(plano), [['a', 'NX-001'], ['b', 'NX-002']]);
});

test('produto inativo também recebe código (pode voltar à vitrine com a etiqueta)', () => {
  const plano = planejarCodigos([p('a', null, 1, { active: false }), p('b', null, 2, { active: true })]);
  assert.deepEqual(propostos(plano), [['a', 'NX-001'], ['b', 'NX-002']]);
});

test('código vazio ou só espaço conta como sem código e guarda o valor original para a trava', () => {
  const plano = planejarCodigos([p('a', '', 1), p('b', '  ', 2)]);
  assert.deepEqual(propostos(plano), [['a', 'NX-001'], ['b', 'NX-002']]);
  assert.deepEqual(plano.atribuir.map((x) => x.codigoAtual), ['', '  ']);
});

test('nunca propõe um código que já existe, mesmo em outra grafia', () => {
  // Defesa extra: com o maior calculado certo isto não acontece, mas se
  // acontecer o código ocupado é pulado, nunca duplicado.
  const plano = planejarCodigos([p('a', 'nx-001', 1), p('b', 'NX-1', 2), p('c', null, 3)]);
  assert.deepEqual(propostos(plano), [['c', 'NX-002']]);
});

test('código existente duplicado (mesma forma canônica) vira aviso, não erro', () => {
  const plano = planejarCodigos([p('a', 'NX-005', 1), p('b', 'nx-005', 2), p('c', null, 3)]);
  assert.deepEqual(propostos(plano), [['c', 'NX-006']]);
  assert.equal(plano.avisos.length, 1);
  assert.match(plano.avisos[0], /NX-005/);
});

test('número gigante digitado à mão aborta em vez de gerar código inválido', () => {
  assert.throws(() => planejarCodigos([p('a', 'NX-99999999999999999', 1), p('b', null, 2)]), /NX-/);
});

test('linhasDoPlano lista mantidos e atribuídos com o resumo', () => {
  const plano = planejarCodigos([p('a', 'NX-002', 1), p('b', null, 2)]);
  const linhas = linhasDoPlano(plano, 2);
  assert.match(linhas[0], /2 produtos; 1 a atribuir; 1 mantidos; último usado: NX-002/);
  assert.ok(linhas.some((l) => /^mantido +NX-002 +a/.test(l)));
  assert.ok(linhas.some((l) => /^atribuir +NX-003 +b/.test(l)));
  assert.match(linhasDoPlano(planejarCodigos([]), 0)[0], /último usado: nenhum/);
});

test('chaveDoCodigo espelha o da /mala: minúsculas, só letra e número, O vira zero, sem acento', () => {
  assert.equal(chaveDoCodigo('NX-O14'), 'nx014');
  assert.equal(chaveDoCodigo('NX014'), 'nx014');
  assert.equal(chaveDoCodigo(' nx 014 '), 'nx014');
  assert.equal(chaveDoCodigo('ÇÃO-1'), 'ca01');
  assert.equal(chaveDoCodigo('---'), '');
});

test('NX014 sem hífen já mantido: a série pula o 14 e nada novo tem a mesma chave', () => {
  const plano = planejarCodigos([p('a', 'NX014', 1), p('b', null, 2), p('c', null, 3)]);
  assert.equal(plano.maior, 14);
  assert.deepEqual(propostos(plano), [['b', 'NX-015'], ['c', 'NX-016']]);
  assert.ok(plano.atribuir.every((x) => chaveDoCodigo(x.code) !== 'nx014'));
});

test('NX-O20 (letra O) já mantido: conta como 20 e o NX-020 não é proposto', () => {
  const plano = planejarCodigos([p('a', 'NX-O20', 1), p('b', null, 2)]);
  assert.equal(plano.maior, 20);
  assert.deepEqual(propostos(plano), [['b', 'NX-021']]);
});

test('dois códigos mantidos com a mesma chave da cliente viram AVISO e ficam como estão', () => {
  const plano = planejarCodigos([p('a', 'NX014', 1, { name: 'Vestido' }), p('b', 'nx-o14', 2, { name: 'Blusa' })]);
  assert.deepEqual(plano.mantidos.map((m) => m.code), ['NX014', 'nx-o14']);
  assert.equal(plano.avisos.length, 1);
  assert.match(plano.avisos[0], /a, Vestido/);
  assert.match(plano.avisos[0], /b, Blusa/);
  assert.match(plano.avisos[0], /\/mala/);
});

test('código mantido que o admin não aceita (acento, barra, mais de 20) vira AVISO', () => {
  const plano = planejarCodigos([
    p('a', 'NX-ÇÃO', 1),
    p('b', 'NX/14', 2),
    p('c', 'X'.repeat(21), 3),
    p('d', 'NX-001', 4),
  ]);
  const naoDigitaveis = plano.avisos.filter((x) => /não pode ser digitado no admin; confira a etiqueta/.test(x));
  assert.equal(naoDigitaveis.length, 3);
  assert.ok(naoDigitaveis.some((x) => x.includes('"NX/14"')));
  assert.equal(plano.mantidos.length, 4);
});

test('propriedade: em lista mista, nenhuma chave da cliente se repete entre propostos e mantidos', () => {
  const existentes = ['NX014', 'NX-O20', 'nx 3', 'NX-0007', 'NX-1-5', 'PROMO-7', 'NXO09', 'nx-o', 'NX-021A'];
  const lista = [];
  let n = 0;
  for (const code of existentes) lista.push(p(`k${n}`, code, n++));
  for (let i = 0; i < 60; i++) lista.push(p(`s${String(i).padStart(3, '0')}`, null, i % 7));
  const plano = planejarCodigos(lista);
  const chavesMantidas = new Set(plano.mantidos.map((m) => chaveDoCodigo(m.code)));
  const chavesNovas = plano.atribuir.map((a) => chaveDoCodigo(a.code));
  assert.equal(plano.atribuir.length, 60);
  assert.equal(new Set(chavesNovas).size, 60);
  assert.ok(chavesNovas.every((c) => !chavesMantidas.has(c)));
  // A série reconhece o maior pela chave: NX-O20 é 20, então começa no 21.
  assert.equal(plano.atribuir[0].code, 'NX-021');
});

test('mascararSegredos tira URL, senha, usuário e host da mensagem de erro', () => {
  const url = 'postgresql://dona_loja:s%40nha123@ep-quiet-1.neon.tech:5432/neondb?sslmode=require';
  const msg = `Can't reach database server at \`ep-quiet-1.neon.tech:5432\` as dona_loja (s@nha123) ${url}`;
  const limpo = mascararSegredos(msg, url);
  for (const segredo of ['ep-quiet-1.neon.tech', 'dona_loja', 's@nha123', 's%40nha123', url]) {
    assert.ok(!limpo.includes(segredo), `vazou ${segredo}: ${limpo}`);
  }
  assert.match(limpo, /<host>:5432/);
  assert.equal(mascararSegredos('erro qualquer', 'isto não é url'), 'erro qualquer');
});

test('não altera a lista recebida', () => {
  const lista = [p('b', null, 2), p('a', null, 1)];
  const copia = JSON.stringify(lista);
  planejarCodigos(lista);
  assert.equal(JSON.stringify(lista), copia);
});
