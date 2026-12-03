import { Body, Controller, Get, Headers, HttpCode, Param, Post, Put, Query, Res } from '@nestjs/common';
import { Ctx, Requires, RequestCtx } from '../auth/current';
import { ProformaService } from './proforma.service';

@Controller('companies/:companyId/proforma-invoices')
export class ProformaController {
  constructor(private readonly svc: ProformaService) {}

  @Post('preview') @HttpCode(200) @Requires('voucher.create')
  preview(@Ctx() ctx: RequestCtx, @Body() b: unknown) {
    return this.svc.preview(ctx, b);
  }

  @Post() @Requires('voucher.create')
  async create(
    @Ctx() ctx: RequestCtx,
    @Body() b: unknown,
    @Headers('idempotency-key') key: string | undefined,
    @Res({ passthrough: true }) res: { status(n: number): void },
  ) {
    const r = await this.svc.create(ctx, b, key);
    res.status(r.created ? 201 : 200);
    return r.proforma;
  }

  @Put(':id') @Requires('voucher.alter_any', 'voucher.alter_own')
  alter(
    @Ctx() ctx: RequestCtx,
    @Param('id') id: string,
    @Body() b: unknown,
    @Headers('if-match') ifMatch?: string,
  ) {
    return this.svc.alter(ctx, id, b, ifMatch);
  }

  @Post(':id/cancel') @HttpCode(200) @Requires('voucher.cancel')
  cancel(@Ctx() ctx: RequestCtx, @Param('id') id: string) {
    return this.svc.cancel(ctx, id);
  }

  @Post(':id/convert') @Requires('voucher.create')
  async convert(
    @Ctx() ctx: RequestCtx,
    @Param('id') id: string,
    @Body() b: unknown,
    @Headers('idempotency-key') key: string | undefined,
    @Res({ passthrough: true }) res: { status(n: number): void },
  ) {
    const r = await this.svc.convert(ctx, id, b, key);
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
