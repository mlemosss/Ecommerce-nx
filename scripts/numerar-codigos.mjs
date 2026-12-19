// Numera os produtos que ainda não têm código da etiqueta: NX-001, NX-002...
// A numeração continua do maior NX-### já usado e nunca mexe em quem já tem código.
//
// Simulação por padrão (só imprime). Para gravar de verdade:
//   DATABASE_URL="<url do banco>" node scripts/numerar-codigos.mjs --aplicar
//
// Roda contra o banco de produção, então tudo aqui é defensivo: só lê sem
// --aplicar; com ele, grava um produto por vez e só se o código ainda estiver
// vazio. Dá para rodar de novo quantas vezes quiser — quem já tem código fica.
import { linhasDoPlano, mascararSegredos, planejarCodigos } from './lib/numerar-codigos.mjs';

const AJUDA = `Uso:
  node scripts/numerar-codigos.mjs            simulação: mostra os códigos, não grava nada
  node scripts/numerar-codigos.mjs --aplicar  grava os códigos mostrados na simulação
  node scripts/numerar-codigos.mjs --ajuda    esta mensagem

O endereço do banco vem da variável DATABASE_URL. No PowerShell:
  $env:DATABASE_URL = "<url do banco>"; node scripts/numerar-codigos.mjs
No Git Bash:
  DATABASE_URL="<url do banco>" node scripts/numerar-codigos.mjs
Ou, com um arquivo .env que tenha DATABASE_URL=...:
  node --env-file=apps/api/.env scripts/numerar-codigos.mjs`;

const args = process.argv.slice(2);
if (args.includes('--ajuda') || args.includes('-h') || args.includes('--help')) {
  console.log(AJUDA);
  process.exit(0);
}
// Opção desconhecida para tudo: um "--apply" digitado errado não pode virar
// uma simulação silenciosa que a dona acha que gravou (nem o contrário).
const desconhecidas = args.filter((a) => a !== '--aplicar');
if (desconhecidas.length) {
  console.error(`Opção desconhecida: ${desconhecidas.join(' ')}\n\n${AJUDA}`);
  process.exit(2);
}
const aplicar = args.includes('--aplicar');

const url = process.env.DATABASE_URL;
if (!url) {
  console.error(`Falta a variável DATABASE_URL (o endereço do banco). Nada foi lido nem gravado.\n\n${AJUDA}`);
  process.exit(1);
}

// Mensagem de erro do Prisma às vezes cita a conexão (usuário, host); nada
// disso sai na tela.
const semSegredo = (texto) => mascararSegredos(texto, url);

// Import só depois da checagem: --ajuda e a falta da variável funcionam
// mesmo numa máquina sem o Prisma Client gerado.
const { PrismaClient } = await import('@prisma/client');
const prisma = new PrismaClient();

let falhas = 0;
// Fora do try: se der erro no meio do --aplicar, o aviso final diz quantos
// já tinham sido gravados, em vez de deixar a dona sem saber.
let atribuidos = 0;
let gravando = false;
try {
  const produtos = await prisma.product.findMany({
    select: { id: true, name: true, code: true, createdAt: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });

  const plano = planejarCodigos(produtos);
  for (const linha of linhasDoPlano(plano, produtos.length)) console.log(linha);
  console.log('');

  if (!aplicar) {
    console.log(`Simulação: ${plano.atribuir.length} a atribuir, ${plano.mantidos.length} mantidos. Nada foi gravado.`);
    console.log('Confira a lista acima. Para gravar, com a DATABASE_URL ainda definida, rode:');
    console.log('  node scripts/numerar-codigos.mjs --aplicar');
  } else {
    gravando = true;
    for (const a of plano.atribuir) {
      try {
        // Trava: só grava se o código ainda é o mesmo que foi lido (vazio).
        // Se alguém deu um código à mão no admin entre a leitura e aqui, o
        // produto é pulado em vez de ter o código da pessoa sobrescrito.
        const { count } = await prisma.product.updateMany({
          where: { id: a.id, code: a.codigoAtual },
          data: { code: a.code },
        });
        if (count === 1) {
          atribuidos++;
          console.log(`gravado   ${a.code}  ${a.name}`);
        } else {
          falhas++;
          console.error(`FALHA     ${a.code}  ${a.name}: o produto mudou ou sumiu desde a leitura; não mexi.`);
        }
      } catch (erro) {
        falhas++;
        const motivo =
          erro?.code === 'P2002'
            ? 'esse código já foi usado por outro produto; rode de novo para pegar o próximo livre'
            : semSegredo(erro?.message ?? erro);
        console.error(`FALHA     ${a.code}  ${a.name}: ${motivo}`);
      }
    }
    console.log(`\nAtribuídos: ${atribuidos}  Mantidos: ${plano.mantidos.length}  Falhas: ${falhas}`);
  }
} catch (erro) {
  falhas++;
  console.error(`Erro: ${semSegredo(erro?.message ?? erro)}`);
  if (gravando) {
    console.error(`Gravados antes do erro: ${atribuidos}. Rode de novo: quem já ganhou código fica como está.`);
  } else {
    console.error('O erro veio antes de qualquer gravação: nada foi gravado.');
  }
} finally {
  await prisma.$disconnect();
}

process.exit(falhas ? 1 : 0);
