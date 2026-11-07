import { Module } from '@nestjs/common';
import { WebhooksController } from './webhooks.controller';
import { OrdersModule } from '../orders/orders.module';
import { SalesModule } from '../sales/sales.module';

@Module({
  imports: [OrdersModule, SalesModule],
  controllers: [WebhooksController],
})
export class WebhooksModule {}
