import { Body, Controller, Get, Patch } from '@nestjs/common';
import { Public } from '../auth/public.decorator';
import { SettingsService } from './settings.service';
import { UpdateSettingsDto } from './dto/settings.dto';

@Controller('settings')
export class SettingsController {
  constructor(private readonly settingsService: SettingsService) {}

  /**
   * Público: a loja lê daqui. Sem os códigos de cupom — com eles, qualquer um
   * levava o desconto de boas-vindas sem se cadastrar. A loja não mostra
   * nenhum código; o admin lê o da newsletter em /newsletter e grava pelo
   * PATCH, que é só de admin e devolve a linha inteira.
   */
  @Public()
  @Get()
  async get() {
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { welcomeCouponCode, winbackCouponCode, stockAlertCouponCode, ...publico } =
      await this.settingsService.get();
    return publico;
  }

  @Patch()
  update(@Body() dto: UpdateSettingsDto) {
    return this.settingsService.update(dto);
  }
}
