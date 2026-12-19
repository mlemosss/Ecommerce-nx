import { CatalogController } from './catalog.controller';
import { CatalogService } from './catalog.service';

function montar() {
  const findMany = jest.fn(async () => [
    { id: 'v1', stock: 3 },
    { id: 'v2', stock: 0 },
  ]);
  const service = new CatalogService({ productVariant: { findMany } } as never);
  return { service, findMany };
}

describe('CatalogService.stock', () => {
  afterEach(() => jest.restoreAllMocks());

  it('lê só id e saldo, de produto ativo (nunca as fotos)', async () => {
    const t = montar();

    await expect(t.service.stock()).resolves.toEqual([
      { id: 'v1', stock: 3 },
      { id: 'v2', stock: 0 },
    ]);
    expect(t.findMany).toHaveBeenCalledWith({
      where: { product: { active: true } },
      select: { id: true, stock: true },
    });
  });

  it('chamadas simultâneas dividem a mesma consulta', async () => {
    const t = montar();

    await Promise.all([t.service.stock(), t.service.stock(), t.service.stock()]);

    expect(t.findMany).toHaveBeenCalledTimes(1);
  });

  it('reaproveita por 15 s e depois consulta de novo', async () => {
    const t = montar();
    const agora = jest.spyOn(Date, 'now');

    agora.mockReturnValue(1_000_000);
    await t.service.stock();
    agora.mockReturnValue(1_000_000 + 14_000);
    await t.service.stock();
    expect(t.findMany).toHaveBeenCalledTimes(1);

    agora.mockReturnValue(1_000_000 + 16_000);
    await t.service.stock();
    expect(t.findMany).toHaveBeenCalledTimes(2);
  });
});

describe('CatalogController: cabeçalhos de cache', () => {
  // O Nest guarda o que o @Header declara nesta chave de metadado do método.
  const cabecalhos = (metodo: unknown) =>
    Reflect.getMetadata('__headers__', metodo as object) as { name: string; value: string }[];

  it('stock e products são cacheáveis pela CDN', () => {
    expect(cabecalhos(CatalogController.prototype.stock)).toEqual([
      { name: 'Cache-Control', value: 'public, s-maxage=20, stale-while-revalidate=40' },
    ]);
    expect(cabecalhos(CatalogController.prototype.findAll)).toEqual([
      { name: 'Cache-Control', value: 'public, s-maxage=60, stale-while-revalidate=120' },
    ]);
  });

  it('stock não aceita query string (a CDN usa a URL inteira como chave)', () => {
    expect(Reflect.getMetadata('__routeArguments__', CatalogController, 'stock')).toBeUndefined();
  });
});
