import { Controller, Get, Header, INestApplication, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { request as httpRequest, IncomingHttpHeaders } from 'http';
import { AddressInfo } from 'net';
import { configureApp } from './configure-app';

// Controller de mentira com o mesmo cabeçalho de cache da rota real: o teste
// monta o app com o `configureApp` de verdade, sem Prisma nem banco.
@Controller('catalog')
class EstoqueFalsoController {
  @Header('Cache-Control', 'public, s-maxage=20, stale-while-revalidate=40')
  @Get('stock')
  stock() {
    return [{ id: 'x', stock: 1 }];
  }
}

@Module({ controllers: [EstoqueFalsoController] })
class ModuloDeTeste {}

let app: INestApplication;
let porta: number;

beforeAll(async () => {
  app = await NestFactory.create(ModuloDeTeste, { bodyParser: false, logger: false });
  configureApp(app);
  await app.listen(0, '127.0.0.1');
  porta = (app.getHttpServer().address() as AddressInfo).port;
});

afterAll(async () => {
  await app.close();
});

/** http puro (e não fetch) para poder mandar o cabeçalho Origin sem filtro. */
function get(caminho: string, origem?: string): Promise<{ status: number; headers: IncomingHttpHeaders }> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      { host: '127.0.0.1', port: porta, path: caminho, headers: origem ? { Origin: origem } : {} },
      (res) => {
        res.resume();
        res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers }));
      }
    );
    req.on('error', reject);
    req.end();
  });
}

describe('configureApp: Vary: Origin para a CDN não misturar respostas de CORS', () => {
  it('origem fora da lista: sem allow-origin, mas COM Vary: Origin', async () => {
    const res = await get('/api/catalog/stock', 'https://x.example');
    expect(res.status).toBe(200);
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
    expect(String(res.headers['vary'])).toMatch(/\bOrigin\b/);
  });

  it('origem da loja: allow-origin e Vary: Origin (sem duplicar)', async () => {
    const res = await get('/api/catalog/stock', 'https://www.noexcusenx.com.br');
    expect(res.status).toBe(200);
    expect(res.headers['access-control-allow-origin']).toBe('https://www.noexcusenx.com.br');
    const vary = String(res.headers['vary']);
    expect(vary).toMatch(/\bOrigin\b/);
    expect(vary.match(/Origin/g)).toHaveLength(1);
  });

  it('sem Origin (servidor, cron): também leva Vary: Origin', async () => {
    const res = await get('/api/catalog/stock');
    expect(res.status).toBe(200);
    expect(String(res.headers['vary'])).toMatch(/\bOrigin\b/);
  });
});
