import { Body, Controller, Get, Headers, HttpCode, Param, Post, Query, Res } from '@nestjs/common';
import { Ctx, Requires, RequestCtx } from '../auth/current';
import { InvoicesService } from './invoices.service';

@Controller('companies/:companyId/invoices')
export class InvoicesController {
  constructor(private readonly svc: InvoicesService) {}

  @Post('preview') @HttpCode(200) @Requires('voucher.create')
  preview(@Ctx() ctx: RequestCtx, @Body() b: unknown) {
    return this.svc.preview(ctx, b);
  }

  @Post() @Requires('voucher.create')
  async create(@Ctx() ctx: RequestCtx, @Body() b: unknown, @Headers('idempotency-key') key: string | undefined,
    @Res({ passthrough: true }) res: { status(n: number): void }) {
    const r = await this.svc.create(ctx, b, key);
    res.status(r.created ? 201 : 200);
    return r.invoice;
  }

  @Get() @Requires('voucher.create', 'report.view')
  list(@Ctx() ctx: RequestCtx, @Query() q: Record<string, string | undefined>) {
    return this.svc.list(ctx, q);
  }

  @Get(':id') @Requires('voucher.create', 'report.view')
  get(@Ctx() ctx: RequestCtx, @Param('id') id: string) {
    return this.svc.get(ctx, id);
  }
}
