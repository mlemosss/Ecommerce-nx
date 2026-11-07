import { Module } from '@nestjs/common';
import { AsaasService } from '../asaas/asaas.service';
import { SalesController } from './sales.controller';
import { SalesService } from './sales.service';

@Module({
  controllers: [SalesController],
  providers: [SalesService, AsaasService],
  exports: [SalesService],
})
export class SalesModule {}
