import { Module } from '@nestjs/common';
import { EmailModule } from '../email/email.module';
import { PrismaModule } from '../prisma/prisma.module';
import { ProtecaoController } from './protecao.controller';
import { ProtecaoDoCheckout } from './protecao.service';
import { TurnstileService } from './turnstile.service';

@Module({
  imports: [PrismaModule, EmailModule],
  controllers: [ProtecaoController],
  providers: [ProtecaoDoCheckout, TurnstileService],
  exports: [ProtecaoDoCheckout],
})
export class ProtecaoModule {}
