import { forwardRef, Module } from '@nestjs/common';
import { AsaasService } from '../asaas/asaas.service';
import { LiberacaoDoPedido } from '../checkout-protecao/liberacao.service';
import { EmailModule } from '../email/email.module';
import { PrismaModule } from '../prisma/prisma.module';
import { SettingsModule } from '../settings/settings.module';
import { EtiquetaService } from './etiqueta.service';
import { ShippingController } from './shipping.controller';
import { ShippingService } from './shipping.service';

@Module({
  imports: [SettingsModule, PrismaModule, forwardRef(() => EmailModule)],
  controllers: [ShippingController],
  // AsaasService nao tem modulo proprio: e provido direto, como em orders.
  providers: [ShippingService, EtiquetaService, LiberacaoDoPedido, AsaasService],
  exports: [ShippingService, EtiquetaService],
})
export class ShippingModule {}
