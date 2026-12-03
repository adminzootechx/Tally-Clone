import { Body, Controller, Get, Headers, Param, Post, Query } from '@nestjs/common';
import { Ctx, RequestCtx, Requires } from '../auth/current';
import { TradeService } from './trade.service';
@Controller('companies/:companyId/trade-docs')
export class TradeController {
 constructor(private readonly service:TradeService) {}
 @Get() @Requires('voucher.create','report.view') list(@Ctx() c:RequestCtx,@Query() q:Record<string,string|undefined>){return this.service.list(c,q);}
 @Get(':id') @Requires('voucher.create','report.view') get(@Ctx() c:RequestCtx,@Param('id') id:string){return this.service.get(c,id);}
 @Post() @Requires('voucher.create') create(@Ctx() c:RequestCtx,@Body() b:unknown,@Headers('idempotency-key') k?:string){return this.service.create(c,b,k);}
 @Post(':id/invoice') @Requires('voucher.create') invoice(@Ctx() c:RequestCtx,@Param('id') id:string,@Body() b:unknown,@Headers('idempotency-key') k?:string){return this.service.invoice(c,id,b,k);}
 @Post(':id/cancel') @Requires('voucher.cancel') cancel(@Ctx() c:RequestCtx,@Param('id') id:string){return this.service.changeStatus(c,id,'cancel');}
 @Post(':id/close') @Requires('voucher.cancel') close(@Ctx() c:RequestCtx,@Param('id') id:string){return this.service.changeStatus(c,id,'close');}
}
