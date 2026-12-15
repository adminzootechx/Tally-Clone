import { Body, Controller, Get, Headers, HttpCode, Param, Post, Put, Query, Res } from '@nestjs/common';
import { Ctx, Requires, RequestCtx } from '../auth/current';
import { PostingService } from './posting.service';

@Controller('companies/:companyId/vouchers')
export class VouchersController {
  constructor(private readonly svc: PostingService) {}

  @Post() @Requires('voucher.create')
  async create(@Ctx() ctx: RequestCtx, @Body() b: unknown, @Headers('idempotency-key') key: string | undefined,
    @Res({ passthrough: true }) res: { status(n: number): void }) {
    const r = await this.svc.create(ctx, b, key);
    res.status(r.created ? 201 : 200);
    return r.voucher;
  }

  // Any-of gate here; the own-vs-any ownership check stays in the service.
  @Put(':id') @Requires('voucher.alter_any', 'voucher.alter_own')
  alter(@Ctx() ctx: RequestCtx, @Param('id') id: string, @Body() b: unknown, @Headers('if-match') ifMatch?: string) {
    return this.svc.alter(ctx, id, b, ifMatch);
  }

  @Post(':id/cancel') @HttpCode(200) @Requires('voucher.cancel')
  cancel(@Ctx() ctx: RequestCtx, @Param('id') id: string) {
    return this.svc.cancel(ctx, id);
  }

  @Post(':id/reverse') @Requires('voucher.reverse')
  async reverse(@Ctx() ctx: RequestCtx, @Param('id') id: string, @Body() b: unknown, @Headers('idempotency-key') key: string | undefined,
    @Res({ passthrough: true }) res: { status(n: number): void }) {
    const r = await this.svc.reverse(ctx, id, b, key);
    res.status(r.created ? 201 : 200);
    return r.voucher;
  }

  @Get()
  list(@Ctx() ctx: RequestCtx, @Query() q: Record<string, string | undefined>) {
    return this.svc.list(ctx, q);
  }

  @Get(':id')
  get(@Ctx() ctx: RequestCtx, @Param('id') id: string) {
    return this.svc.get(ctx, id);
  }
}
