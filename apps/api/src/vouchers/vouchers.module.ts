import { Module } from '@nestjs/common';
import { PostingService } from './posting.service';
import { VouchersController } from './vouchers.controller';

@Module({ controllers: [VouchersController], providers: [PostingService], exports: [PostingService] })
export class VouchersModule {}
