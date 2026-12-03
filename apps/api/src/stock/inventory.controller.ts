import { Body, Controller, Get, Headers, Inject, Param, Post, Put, Query } from '@nestjs/common';
import { baseQuantity, countAdjustment, fyOf, locationBalances, locationKey, parseQty, reorderNeeded } from '@bahi/shared';
import { Kysely, sql } from 'kysely';
import { Ctx, RequestCtx, Requires } from '../auth/current';
import { recordEdit } from '../audit/edit-log';
import { AppError } from '../common/app-error';
import { asOfOf, isoDate, str, UUID } from '../common/validate';
import { DB } from '../db/database';
import { withOrgTx } from '../db/tx';
import { PostingService } from '../vouchers/posting.service';
import { checkDate } from '../vouchers/rules';
import { assertStock } from './stock.service';
import { checkLocation, locationHistory } from './inventory.service';
const bad=(m:string)=>new AppError('BAD_REQUEST',m,400);
const quantity=(s:unknown)=>{try{return parseQty(s).toString();}catch{throw bad('Enter quantities and rates as non-negative decimal strings.');}};
const id=(v:unknown):string|null=>{if(v===undefined||v===null||v==='')return null;if(typeof v!=='string'||!UUID.test(v))throw bad('Choose from the list.');return v;};
@Controller('companies/:companyId/inventory')
export class InventoryController {
 constructor(@Inject(DB) private readonly db:Kysely<DB>,private readonly posting:PostingService){}
 @Get('setup') @Requires('masters.manage','report.view','voucher.create')
 setup(@Ctx() c:RequestCtx){return withOrgTx(this.db,c.orgId,async tx=>({
  masters:await tx.selectFrom('inventory_masters').selectAll().where('company_id','=',c.companyId!).orderBy('name').execute(),
  batches:await tx.selectFrom('stock_batches').selectAll().select([sql<string>`to_char(expires_on,'YYYY-MM-DD')`.as('expires_on'),sql<string>`to_char(manufactured_on,'YYYY-MM-DD')`.as('manufactured_on')]).where('company_id','=',c.companyId!).orderBy('name').execute(),
  settings:await tx.selectFrom('item_inventory_settings').selectAll().where('company_id','=',c.companyId!).execute(),
  prices:await tx.selectFrom('item_prices').selectAll().select([sql<string>`to_char(valid_from,'YYYY-MM-DD')`.as('valid_from'),sql<string>`to_char(valid_until,'YYYY-MM-DD')`.as('valid_until')]).where('company_id','=',c.companyId!).orderBy('item_prices.valid_from','desc').execute(),
 }));}
 @Post('masters') @Requires('masters.manage')
 master(@Ctx() c:RequestCtx,@Body() b:any){
  if(!['warehouse','group','unit','price_list'].includes(b?.kind))throw bad('Choose a master type.');
  const name=str(b,'name',100);
  return withOrgTx(this.db,c.orgId,async tx=>{
   await this.posting.lockCompany(tx,c);
   const exists=await tx.selectFrom('inventory_masters').select('id').where('company_id','=',c.companyId!).where('kind','=',b.kind).where('name','=',name).executeTakeFirst();
   if(exists)throw new AppError('DUPLICATE_NAME','That name already exists.',409);
   const after=await tx.insertInto('inventory_masters').values({org_id:c.orgId,company_id:c.companyId!,kind:b.kind,name}).returningAll().executeTakeFirstOrThrow();
   await recordEdit(tx,c,{companyId:c.companyId!,entity:'inventory_master',entityId:after.id,action:'create',after});return after;
  });
 }
 @Post('batches') @Requires('masters.manage')
 batch(@Ctx() c:RequestCtx,@Body() b:any){
  const itemId=id(b?.itemId);if(!itemId)throw bad('Choose an item.');
  const name=str(b,'name',100),made=b.manufacturedOn?isoDate(b.manufacturedOn,'manufacturedOn'):null,expiry=b.expiresOn?isoDate(b.expiresOn,'expiresOn'):null;
  if(made&&expiry&&expiry<made)throw bad('Expiry cannot precede manufacture.');
  return withOrgTx(this.db,c.orgId,async tx=>{
   await this.posting.lockCompany(tx,c);
   const item=await tx.selectFrom('items').select('id').where('id','=',itemId).where('company_id','=',c.companyId!).where('kind','=','goods').executeTakeFirst();if(!item)throw bad('Choose a stock item.');
   const exists=await tx.selectFrom('stock_batches').select('id').where('company_id','=',c.companyId!).where('item_id','=',itemId).where('name','=',name).executeTakeFirst();if(exists)throw new AppError('DUPLICATE_NAME','That batch already exists.',409);
   const after=await tx.insertInto('stock_batches').values({org_id:c.orgId,company_id:c.companyId!,item_id:itemId,name,manufactured_on:made,expires_on:expiry}).returningAll().executeTakeFirstOrThrow();
   await recordEdit(tx,c,{companyId:c.companyId!,entity:'stock_batch',entityId:after.id,action:'create',after});return after;
  });
 }
 @Put('items/:id') @Requires('masters.manage')
 settings(@Ctx() c:RequestCtx,@Param('id') itemId:string,@Body() b:any){
  if(!UUID.test(itemId))throw bad('Choose an item.');
  const values={group_id:id(b?.groupId),unit_id:id(b?.unitId),alternate_unit_id:id(b?.alternateUnitId),alternate_factor:quantity(b?.alternateFactor??'1'),reorder_qty:quantity(b?.reorderQty??'0')};
  if(values.alternate_factor==='0')throw bad('Conversion factor must be positive.');
  return withOrgTx(this.db,c.orgId,async tx=>{
   await this.posting.lockCompany(tx,c);
   const item=await tx.selectFrom('items').selectAll().where('company_id','=',c.companyId!).where('id','=',itemId).executeTakeFirst();if(!item)throw bad('Choose an item.');
   for(const [v,kind] of [[values.group_id,'group'],[values.unit_id,'unit'],[values.alternate_unit_id,'unit']] as const)if(v){
    const m=await tx.selectFrom('inventory_masters').selectAll().where('company_id','=',c.companyId!).where('id','=',v).where('kind','=',kind).where('active','=',true).executeTakeFirst();if(!m)throw bad('Choose masters of this company.');
    if(v===values.unit_id&&m.name!==item.unit)throw bad(`Base unit must match the item's unit (${item.unit}).`);
   }
   const before=await tx.selectFrom('item_inventory_settings').selectAll().where('company_id','=',c.companyId!).where('item_id','=',itemId).executeTakeFirst();
   await tx.insertInto('item_inventory_settings').values({org_id:c.orgId,company_id:c.companyId!,item_id:itemId,...values}).onConflict(oc=>oc.columns(['company_id','item_id']).doUpdateSet(values)).execute();
   await recordEdit(tx,c,{companyId:c.companyId!,entity:'item',entityId:itemId,action:'alter',before,after:values});return values;
  });
 }
 @Post('prices') @Requires('masters.manage')
 price(@Ctx() c:RequestCtx,@Body() b:any){
  const itemId=id(b?.itemId),listId=id(b?.priceListId);if(!itemId||!listId)throw bad('Choose an item and price list.');
  const from=isoDate(b.validFrom,'validFrom'),until=b.validUntil?isoDate(b.validUntil,'validUntil'):null;
  if(until&&until<from)throw bad('End date precedes start date.');
  const rate=quantity(b.rate),min=quantity(b.minQty??'0');
  return withOrgTx(this.db,c.orgId,async tx=>{
   await this.posting.lockCompany(tx,c);
   const list=await tx.selectFrom('inventory_masters').select('id').where('company_id','=',c.companyId!).where('id','=',listId).where('kind','=','price_list').executeTakeFirst();
   const item=await tx.selectFrom('items').select('id').where('company_id','=',c.companyId!).where('id','=',itemId).executeTakeFirst();if(!list||!item)throw bad('Choose an item and price list of this company.');
   const before=await tx.selectFrom('item_prices').selectAll().where('company_id','=',c.companyId!).where('item_id','=',itemId).where('price_list_id','=',listId).where('valid_from','=',from).where('min_qty','=',min).executeTakeFirst();
   const after=await tx.insertInto('item_prices').values({org_id:c.orgId,company_id:c.companyId!,item_id:itemId,price_list_id:listId,valid_from:from,valid_until:until,min_qty:min,rate}).onConflict(oc=>oc.columns(['company_id','price_list_id','item_id','valid_from','min_qty']).doUpdateSet({rate,valid_until:until})).returningAll().executeTakeFirstOrThrow();
   await recordEdit(tx,c,{companyId:c.companyId!,entity:'item_price',entityId:after.id,action:before?'alter':'create',before,after});return after;
  });
 }
 @Get('balances') @Requires('report.view','voucher.create')
 balances(@Ctx() c:RequestCtx,@Query('asOf') asOf?:string){const date=asOfOf(asOf);return withOrgTx(this.db,c.orgId,async tx=>{
  const balances=locationBalances(await locationHistory(tx,c.companyId!,date));
  const items=await tx.selectFrom('items as i').leftJoin('item_inventory_settings as s',j=>j.onRef('s.item_id','=','i.id').onRef('s.company_id','=','i.company_id')).select(['i.id','i.name','i.unit','s.reorder_qty']).where('i.company_id','=',c.companyId!).where('i.kind','=','goods').execute();
  const rows=[...balances].map(([key,qty])=>{const [itemId,warehouseId,batchId]=key.split('|');return {itemId,warehouseId:warehouseId||null,batchId:batchId||null,qty};});
  // Totals use the same pure balance reducer with locations folded together.
  const totals=locationBalances((await locationHistory(tx,c.companyId!,date)).map(m=>({...m,warehouseId:null,batchId:null})));
  return {date,rows,items:items.map(i=>({...i,qty:totals.get(locationKey(i.id,null,null))??'0',reorderNeeded:reorderNeeded(totals.get(locationKey(i.id,null,null))??'0',i.reorder_qty??'0')}))};
 });}
 @Post('movements') @Requires('voucher.create')
 movement(@Ctx() c:RequestCtx,@Body() b:any,@Headers('idempotency-key') key?:string){
  if(!key||!UUID.test(key))throw bad('Missing Idempotency-Key header.');
  if(!['transfer','physical_stock'].includes(b?.kind))throw bad('Choose transfer or physical stock.');
  const itemId=id(b.itemId);if(!itemId)throw bad('Choose an item.');
  const date=isoDate(b.date,'date'),from=id(b.warehouseId),to=id(b.toWarehouseId),batch=id(b.batchId),q=quantity(b.qty);
  return withOrgTx(this.db,c.orgId,async tx=>{
   const co=await this.posting.lockCompany(tx,c);
   const seen=await tx.selectFrom('stock_docs').select(['id','number']).where('company_id','=',c.companyId!).where('idempotency_key','=',key).executeTakeFirst();if(seen)return seen;
   checkDate(date,co);
   const item=await tx.selectFrom('items').select('id').where('company_id','=',c.companyId!).where('id','=',itemId).where('kind','=','goods').where('active','=',true).executeTakeFirst();if(!item)throw bad('Choose an active stock item.');
   await checkLocation(tx,c.companyId!,itemId,from,batch,date,false);
   const balance=locationBalances(await locationHistory(tx,c.companyId!,date)).get(locationKey(itemId,from,batch))??'0';
   let moves:{kind:'in'|'out'|'consume'|'produce';qty:string;value:string|null;warehouse_id:string|null}[];
   if(b.kind==='transfer'){
    if(from===to||q==='0')throw bad('Choose different godowns and a positive quantity.');
    await checkLocation(tx,c.companyId!,itemId,to,batch,date,false);
    moves=[{kind:'consume',qty:q,value:null,warehouse_id:from},{kind:'produce',qty:q,value:null,warehouse_id:to}];
   }else{
    const adjustment=countAdjustment(q,balance,quantity(b.rate??'0'));
    if(adjustment.qty==='0')throw bad('Physical quantity already matches the books.');
    moves=[{kind:adjustment.direction,qty:adjustment.qty,value:adjustment.direction==='in'?adjustment.value:null,warehouse_id:from}];
   }
   const fy=fyOf(date,co.fyStartMonth).label;
   const {n}=await tx.selectFrom('stock_docs').select(sql<number>`count(*)::int+1`.as('n')).where('company_id','=',c.companyId!).where('kind','=',b.kind).where('fy','=',fy).executeTakeFirstOrThrow();
   const number=`${b.kind==='transfer'?'TR':'PS'}/${String(n).padStart(4,'0')}`;
   const doc=await tx.insertInto('stock_docs').values({org_id:c.orgId,company_id:c.companyId!,kind:b.kind,number,fy,date,add_cost:'0.00',against_voucher_id:null,narration:typeof b.narration==='string'?b.narration.slice(0,1000):null,idempotency_key:key,created_by_user_id:c.userId}).returning('id').executeTakeFirstOrThrow();
   await tx.insertInto('stock_moves').values(moves.map(m=>({...m,org_id:c.orgId,company_id:c.companyId!,date,stock_doc_id:doc.id,voucher_id:null,item_id:itemId,batch_id:batch,share:null,of_voucher_id:null}))).execute();
   await assertStock(tx,c.companyId!);
   await recordEdit(tx,c,{companyId:c.companyId!,entity:'stock_doc',entityId:doc.id,action:'create',after:{number,date,kind:b.kind,moves,countedQty:b.kind==='physical_stock'?q:undefined}});return {...doc,number};
  });
 }
}
