// Testa as opções do scripts/numerar-codigos.mjs rodando o script de verdade,
// sempre SEM DATABASE_URL: nenhum caso aqui chega a abrir conexão — ou para
// na opção inválida, ou para na falta da variável.
// Rodar: node --test scripts/lib/numerar-codigos.cli.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../numerar-codigos.mjs', import.meta.url));
const env = { ...process.env };
delete env.DATABASE_URL;

function rodar(...args) {
  const r = spawnSync(process.execPath, [script, ...args], { env, encoding: 'utf8', timeout: 20_000 });
  return { status: r.status, saida: `${r.stdout}${r.stderr}` };
}

for (const opcao of ['--apply', '--aplicar=false', '-a', '--aplicar --forcar']) {
  test(`"${opcao}" é recusada com código 2 e nada acontece`, () => {
    const r = rodar(...opcao.split(' '));
    assert.equal(r.status, 2);
    assert.match(r.saida, /Opção desconhecida/);
  });
}

test('--ajuda mostra o uso e sai com 0', () => {
  const r = rodar('--ajuda');
  assert.equal(r.status, 0);
  assert.match(r.saida, /--aplicar/);
});

test('sem opção e sem DATABASE_URL: avisa a falta da variável e sai com 1', () => {
  const r = rodar();
  assert.equal(r.status, 1);
  assert.match(r.saida, /Falta a variável DATABASE_URL/);
  assert.match(r.saida, /Nada foi lido nem gravado/);
});

test('--aplicar sem DATABASE_URL: mesma recusa, sai com 1', () => {
  const r = rodar('--aplicar');
  assert.equal(r.status, 1);
  assert.match(r.saida, /Falta a variável DATABASE_URL/);
});
