import { Module } from '@nestjs/common';
import { PostingService } from './posting.service';
import { VouchersController } from './vouchers.controller';
import { DraftsController } from './drafts.controller';
import { RecurringController } from './recurring.controller';

@Module({ controllers: [VouchersController, DraftsController, RecurringController], providers: [PostingService], exports: [PostingService] })
export class VouchersModule {}
