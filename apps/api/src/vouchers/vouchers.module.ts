import { Module } from '@nestjs/common';
import { PostingService } from './posting.service';
import { VouchersController } from './vouchers.controller';
import { DraftsController } from './drafts.controller';

@Module({ controllers: [VouchersController, DraftsController], providers: [PostingService], exports: [PostingService] })
export class VouchersModule {}
