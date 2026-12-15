import { InventoryController } from './stock/inventory.controller';
import { TradeController } from './trade/trade.controller';
import { TradeService } from './trade/trade.service';
import { INestApplication, Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AuthController } from './auth/auth.controller';
import { SessionGuard } from './auth/session.guard';
import { CompaniesController } from './companies/companies.controller';
import { MembersController } from './companies/members.controller';
import { EnvelopeFilter } from './common/envelope.filter';
import { EnvelopeInterceptor } from './common/envelope.interceptor';
import { DatabaseModule } from './db/database';
import { MastersController } from './masters/masters.controller';
import { OpeningBillsController } from './masters/opening-bills.controller';
import { PartiesController } from './masters/parties.controller';
import { BranchesTaxController } from './masters/branches-tax.controller';
import { CostCentresController } from './masters/cost-centres.controller';
import { AttachmentsController } from './attachments/attachments.controller';
import { FixedAssetsController } from './assets/fixed-assets.controller';
import { FxController } from './fx/fx.controller';
import { DashboardModule } from './dashboard/dashboard.module';
import { ReportsModule } from './reports/reports.module';
import { VouchersModule } from './vouchers/vouchers.module';
import { BankingController } from './banking/banking.controller';
import { MailSource } from './banking/mail-source';
import { JobsController, StatementMailController } from './banking/statement-mail.controller';
import { StatementMailService } from './banking/statement-mail.service';
import { GstController } from './gst/gst.controller';
import { HealthController } from './health.controller';
import { InvoicesController } from './invoices/invoices.controller';
import { InvoicesService } from './invoices/invoices.service';
import { ProformaController } from './invoices/proforma.controller';
import { ProformaService } from './invoices/proforma.service';
import { StockController } from './stock/stock.controller';

@Module({
  imports: [DatabaseModule, VouchersModule, ReportsModule, DashboardModule],
  controllers: [InventoryController, TradeController, HealthController, AuthController, MembersController, CompaniesController, MastersController, OpeningBillsController, PartiesController, BranchesTaxController, CostCentresController, AttachmentsController, FixedAssetsController, FxController, StockController, InvoicesController, ProformaController, GstController, StatementMailController, JobsController, BankingController],
  providers: [
    MailSource, StatementMailService,
    InvoicesService,
    TradeService, ProformaService,
    { provide: APP_GUARD, useClass: SessionGuard },
    { provide: APP_FILTER, useClass: EnvelopeFilter },
    { provide: APP_INTERCEPTOR, useClass: EnvelopeInterceptor },
  ],
})
export class AppModule {}

/** Shared by main.ts and test helpers so both boot identically. */
export function configure(app: INestApplication) {
  // A 5,000-line bank statement is a few megabytes; the framework's default of 100 KB refused a few hundred lines.
  (app as NestExpressApplication).useBodyParser('json', { limit: '5mb' });
  // Attachments arrive as the file itself. 4 MB because Vercel refuses request bodies over 4.5 MB. The type is checked again from the bytes.
  (app as NestExpressApplication).useBodyParser('raw', { type: ['application/pdf', 'text/csv', 'application/octet-stream', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/vnd.ms-excel', 'image/png', 'image/jpeg', 'image/webp'], limit: '4mb' });
  app.setGlobalPrefix('api/v1');
}
