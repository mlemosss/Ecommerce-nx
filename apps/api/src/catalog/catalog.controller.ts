import { Controller, Get, Header, Param, Query } from '@nestjs/common';
import { Public } from '../auth/public.decorator';
import { CatalogService } from './catalog.service';

@Controller('catalog')
export class CatalogController {
  constructor(private readonly catalogService: CatalogService) {}

  /**
   * Só os saldos, para a página da mala atualizar. Sem `@Query` de propósito:
   * a CDN usa a URL inteira como chave de cache, e `?x=aleatório` furaria o
   * cache e levaria cada requisição ao banco.
   */
  @Public()
  @Header('Cache-Control', 'public, s-maxage=20, stale-while-revalidate=40')
  @Get('stock')
  stock() {
    return this.catalogService.stock();
  }

  @Public()
  @Header('Cache-Control', 'public, s-maxage=60, stale-while-revalidate=120')
  @Get('products')
  findAll(@Query('category') category?: string) {
    return this.catalogService.findAll(category);
  }

  @Public()
  @Get('products/:slug')
  findBySlug(@Param('slug') slug: string) {
    return this.catalogService.findBySlug(slug);
  }
}
