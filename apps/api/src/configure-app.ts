import { INestApplication, ValidationPipe } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { json, urlencoded } from 'express';
import type { NextFunction, Request, Response } from 'express';
import { requestContextMiddleware } from './common/request-context';
import { PrismaExceptionFilter } from './common/prisma-exception.filter';
import { origemPermitida } from './common/cors';

export function configureApp(app: INestApplication): void {
  app.setGlobalPrefix('api');
  // `Vary: Origin` em TODA resposta, registrado antes do CORS. Para origem fora
  // da lista a biblioteca `cors` não escreve cabeçalho nenhum (nem o Vary), e o
  // catálogo e o estoque ficam em cache na CDN (`s-maxage`). Sem o Vary, uma
  // única chamada com Origin estranho deixaria em cache uma resposta sem
  // `Access-Control-Allow-Origin` servida a todo mundo: o navegador da loja
  // recusaria e o site cairia no catálogo de reserva (preço velho). Com o Vary,
  // a CDN separa as cópias por Origin. `res.vary` não duplica o valor que a
  // própria `cors` acrescenta para origem permitida. Fica aqui (e não no
  // main.ts) para valer também na entrada serverless da Vercel.
  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.vary('Origin');
    next();
  });
  // Origem fora da lista não é bloqueada aqui: só não recebe os cabeçalhos de
  // CORS, e o navegador recusa a resposta. Ver `common/cors.ts`.
  app.enableCors({ origin: (origem, responder) => responder(null, origemPermitida(origem)) });
  // Antes de tudo: guarda a URL pública desta requisição, usada para montar as
  // URLs absolutas das fotos de produto.
  app.use(requestContextMiddleware);
  // Uploads de imagem chegam como dataURL base64 no corpo JSON; o limite padrão do
  // Express (~100kb) estoura com fotos ("request entity too large" / 413). Elevado
  // para caber fotos comprimidas do celular. (bodyParser desativado no main.ts.)
  app.use(json({ limit: '15mb' }));
  app.use(urlencoded({ extended: true, limit: '15mb' }));
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
  // Restrição do banco vira mensagem legível em vez de "Internal server error".
  app.useGlobalFilters(new PrismaExceptionFilter(app.get(HttpAdapterHost)));
}
