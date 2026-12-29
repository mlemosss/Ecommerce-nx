import { Module } from '@nestjs/common';
import { OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';
import { AsaasService } from '../asaas/asaas.service';
import { CouponsModule } from '../coupons/coupons.module';
import { SettingsModule } from '../settings/settings.module';
import { ShippingModule } from '../shipping/shipping.module';
import { EmailModule } from '../email/email.module';
import { AbandonedCartModule } from '../abandoned-cart/abandoned-cart.module';
import { MetaModule } from '../meta/meta.module';
import { ProtecaoModule } from '../checkout-protecao/protecao.module';
import { LiberacaoDoPedido } from '../checkout-protecao/liberacao.service';

@Module({
  imports: [
    CouponsModule,
    SettingsModule,
    ShippingModule,
    EmailModule,
    AbandonedCartModule,
    // O Purchase da API de Conversões sai daqui, quando o pagamento confirma.
    MetaModule,
    ProtecaoModule,
  ],
  controllers: [OrdersController],
  providers: [OrdersService, AsaasService, LiberacaoDoPedido],
  exports: [OrdersService],
})
export class OrdersModule {}
