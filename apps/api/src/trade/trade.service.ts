import { checkLocation } from '../stock/inventory.service';
import { Inject, Injectable } from '@nestjs/common';
import { fyOf, parseQty, parseMoney, toMoneyString } from '@bahi/shared';
import { Kysely, sql, Transaction } from 'kysely';
import { recordEdit } from '../audit/edit-log';
import { RequestCtx } from '../auth/current';
import { AppError } from '../common/app-error';
import { isoDate, UUID } from '../common/validate';
import { DB } from '../db/database';
import { withOrgTx } from '../db/tx';
import { InvoicesService, InvoiceInput, InvoiceLineIn, parseInvoiceInput } from '../invoices/invoices.service';
import { PostingService } from '../vouchers/posting.service';
import { checkDate } from '../vouchers/rules';
import { assertStock } from '../stock/stock.service';
import { checkQuantity, pending, portion, tradeSource, usedQuantities } from './trade-links';

type Tx = Transaction<DB>;
const kinds = ['sales_order','purchase_order','delivery_note','receipt_note'] as const;
type Kind = typeof kinds[number];
const bad = (message: string) => new AppError('BAD_REQUEST', message, 400);
const prefixes = { sales_order: 'SO', purchase_order: 'PO', delivery_note: 'DN', receipt_note: 'RN' };
@Injectable()
export class TradeService {
 constructor(@Inject(DB) private readonly db: Kysely<DB>, private readonly posting: PostingService, private readonly invoices: InvoicesService) {}
 list(ctx: RequestCtx, q: Record<string,string|undefined>) {
  if (!kinds.includes(q.kind as Kind)) throw bad('Choose a document type.');
  const limit = 100;
  const offset = Number(q.offset ?? '0');
  if (!Number.isSafeInteger(offset) || offset < 0) throw bad('Invalid page.');
  return withOrgTx(this.db, ctx.orgId, async tx => {
   const rows = await tx.selectFrom('trade_docs as d').innerJoin('ledgers as l','l.id','d.party_ledger_id')
    .select(['d.id','d.number','d.kind','d.status','d.total','l.name as party',sql<string>`to_char(d.date,'YYYY-MM-DD')`.as('date')])
    .where('d.company_id','=',ctx.companyId!).where('d.kind','=',q.kind as Kind).orderBy('d.date','desc').orderBy('d.created_at','desc').orderBy('d.id','desc').limit(limit+1).offset(offset).execute();
   return { rows: rows.slice(0,limit), nextOffset: rows.length > limit ? offset+limit : null };
  });
 }
 get(ctx: RequestCtx,id:string) {
  if (!UUID.test(id)) throw bad('Invalid document.');
  return withOrgTx(this.db,ctx.orgId,tx=>this.render(tx,ctx,id));
 }
 async render(tx:Tx,ctx:RequestCtx,id:string) {
  const d = await tx.selectFrom('trade_docs as d').innerJoin('ledgers as l','l.id','d.party_ledger_id')
   .selectAll('d').select(['l.name as party',sql<string>`to_char(d.date,'YYYY-MM-DD')`.as('documentDate'),sql<string>`to_char(d.expected_date,'YYYY-MM-DD')`.as('expectedDate')])
   .where('d.company_id','=',ctx.companyId!).where('d.id','=',id).executeTakeFirst();
  if (!d) throw new AppError('NOT_FOUND','Document not found.',404);
  const lines = await tx.selectFrom('trade_lines as l').innerJoin('items as i','i.id','l.item_id').selectAll('l').select(['i.name','i.unit'])
   .where('l.company_id','=',ctx.companyId!).where('l.doc_id','=',id).orderBy('line_no').execute();
  const rendered = [];
  for (const l of lines) rendered.push({...l, pendingQty: await pending(tx,ctx.companyId!,l.id,l.qty)});
  const children = await tx.selectFrom('trade_lines as l').innerJoin('trade_docs as d','d.id','l.doc_id').select(['d.id','d.number','d.kind','d.status'])
   .where('l.company_id','=',ctx.companyId!).where('l.source_line_id','in',lines.map(l=>l.id)).distinct().execute();
  const invoices = await tx.selectFrom('trade_invoice_links as l').innerJoin('vouchers as v','v.id','l.voucher_id').select(['v.id','v.number','v.status'])
   .where('l.company_id','=',ctx.companyId!).where('l.trade_line_id','in',lines.map(l=>l.id)).distinct().execute();
  return {...d,date:d.documentDate,lines:rendered,children,invoices};
 }
 create(ctx:RequestCtx,b:any,key?:string) {
  if (!key || !UUID.test(key)) throw bad('Missing Idempotency-Key header.');
  if (!kinds.includes(b?.kind)) throw bad('Choose a document type.');
  const kind:Kind=b.kind, note=kind.endsWith('_note'), outward=kind==='sales_order'||kind==='delivery_note';
  return withOrgTx(this.db,ctx.orgId,async tx=>{
   const co=await this.posting.lockCompany(tx,ctx);
   const seen=await tx.selectFrom('trade_docs').select('id').where('company_id','=',ctx.companyId!).where('idempotency_key','=',key).executeTakeFirst();
   if(seen) return this.render(tx,ctx,seen.id);
   const date=isoDate(b.date,'date'); checkDate(date,co);
   const expected=b.expectedDate?isoDate(b.expectedDate,'expectedDate'):null;
   if(expected && expected<date) throw bad('Expected date cannot precede the document.');
   let a:InvoiceInput;
   let sources:(string|null)[]=[];
   if(note) {
    if(!Array.isArray(b.lines)||!b.lines.length||b.lines.length>500) throw bad('Select order lines to fulfil.');
    let sourceDocument:string|undefined;
    const ls:InvoiceLineIn[]=[];
    const used=new Map<string,string[]>();
    let template:InvoiceInput|undefined;
    for(const l of b.lines) {
     if(!UUID.test(l?.sourceLineId??'')) throw bad('Choose an order line.');
     const s=await tradeSource(tx,ctx.companyId!,l.sourceLineId);
     if(s.kind!==(outward?'sales_order':'purchase_order')||s.status!=='open'||date<s.date) throw bad('Choose an open order dated on or before this note.');
     if(sourceDocument && sourceDocument!==s.doc_id) throw bad('Use one order per note.');
     sourceDocument=s.doc_id; template=s.document as InvoiceInput;
     const quantities=used.get(s.id)??await usedQuantities(tx,ctx.companyId!,s.id);
     checkQuantity(s.qty,quantities,l.qty); used.set(s.id,[...quantities,l.qty]);
     ls.push({...portion(s.entered as InvoiceLineIn,l.qty), warehouseId: l.warehouseId || undefined, batchId: l.batchId || undefined}); sources.push(s.id);
    }
    a={...template!,date,lines:ls,narration:typeof b.narration==='string'?b.narration.slice(0,1000):undefined};
   } else {
    a=parseInvoiceInput({...b,type:outward?'sales':'purchase'});
    if(a.lines.some(l=>l.tradeLineId)||a.proformaInvoiceId||a.replacesVoucherId) throw bad('Create an order without invoice links.');
    sources=a.lines.map(()=>null);
   }
   const p=await this.invoices.resolveInvoice(tx,ctx,a,{includeEntries:false,blockCredit:false});
   for(const l of a.lines) {
    if(!l.itemId||!l.qty||parseQty(l.qty).isZero()||p.items.get(l.itemId)?.kind!=='goods') throw bad('Orders and notes require stock items and positive quantities.');
   }
   const fy=fyOf(date,co.fyStartMonth).label;
   const {n}=await tx.selectFrom('trade_docs').select(sql<number>`count(*)::int+1`.as('n')).where('company_id','=',ctx.companyId!).where('kind','=',kind).where('fy','=',fy).executeTakeFirstOrThrow();
   const number=`${prefixes[kind]}/${String(n).padStart(4,'0')}`;
   let stockId:string|null=null;
   if(note) {
    for (const l of a.lines) {
     if ((l.warehouseId && !UUID.test(l.warehouseId)) || (l.batchId && !UUID.test(l.batchId))) throw bad('Choose a valid godown and batch.');
     await checkLocation(tx,ctx.companyId!,l.itemId!,l.warehouseId,l.batchId,date,outward);
    }
    const sd=await tx.insertInto('stock_docs').values({org_id:ctx.orgId,company_id:ctx.companyId!,kind:kind as 'delivery_note'|'receipt_note',number,fy,date,narration:a.narration??null,add_cost:'0.00',against_voucher_id:null,idempotency_key:key,created_by_user_id:ctx.userId}).returning('id').executeTakeFirstOrThrow();
    stockId=sd.id;
    await tx.insertInto('stock_moves').values(a.lines.map((l,i)=>({org_id:ctx.orgId,company_id:ctx.companyId!,stock_doc_id:sd.id,voucher_id:null,date,item_id:l.itemId!,kind:outward?'out' as const:'in' as const,qty:l.qty!,warehouse_id:l.warehouseId??null,batch_id:l.batchId??null,value:outward?null:p.calc.lines[i].taxable,share:null,of_voucher_id:null}))).execute();
    // Non-creditable purchase taxes form part of stock value.
    if(!outward && a.lines.some(l=>!l.itcEligible)) throw bad('Receipt notes currently require eligible input tax. Use a direct purchase bill for blocked-credit purchases.');
    await assertStock(tx,ctx.companyId!);
    await recordEdit(tx,ctx,{companyId:ctx.companyId!,entity:'stock_doc',entityId:sd.id,action:'create',after:{kind,number,date,lines:a.lines}});
   }
   const d=await tx.insertInto('trade_docs').values({org_id:ctx.orgId,company_id:ctx.companyId!,kind,number,fy,date,expected_date:expected,party_ledger_id:a.partyLedgerId,entered:JSON.stringify(a),total:p.calc.totals.grandTotal,stock_doc_id:stockId,idempotency_key:key,created_by_user_id:ctx.userId}).returning('id').executeTakeFirstOrThrow();
   await tx.insertInto('trade_lines').values(a.lines.map((l,i)=>({org_id:ctx.orgId,company_id:ctx.companyId!,doc_id:d.id,line_no:i+1,item_id:l.itemId!,qty:l.qty!,source_line_id:sources[i],entered:JSON.stringify(l)}))).execute();
   const after=await this.render(tx,ctx,d.id);
   await recordEdit(tx,ctx,{companyId:ctx.companyId!,entity:'trade_doc',entityId:d.id,action:'create',after});
   if(note) for(const id of new Set(sources)) {
    const s=await tradeSource(tx,ctx.companyId!,id!);
    await recordEdit(tx,ctx,{companyId:ctx.companyId!,entity:'trade_doc',entityId:s.doc_id,action:'alter',after:{fulfilledBy:d.id,number}});
   }
   return after;
  });
 }
 changeStatus(ctx:RequestCtx,id:string,action:'cancel'|'close') {
  if(!UUID.test(id)) throw bad('Invalid document.');
  return withOrgTx(this.db,ctx.orgId,async tx=>{
   const co=await this.posting.lockCompany(tx,ctx), before=await this.render(tx,ctx,id);
   checkDate(before.date,co);
   if(before.status==='cancelled') throw bad('This document is already cancelled.');
   if(action==='close'&&!before.kind.endsWith('_order')) throw bad('Only an order can be short closed.');
   if(action==='cancel' && (before.children.some(d=>d.status!=='cancelled')||before.invoices.some(v=>v.status==='active'))) throw new AppError('HAS_DEPENDENTS','Cancel linked notes and invoices first.',409);
   await tx.updateTable('trade_docs').set({status:action==='cancel'?'cancelled':'closed',version:sql`version+1`}).where('id','=',id).execute();
   if(before.stock_doc_id) {
    await tx.updateTable('stock_docs').set({status:'cancelled'}).where('id','=',before.stock_doc_id).execute();
    await assertStock(tx,ctx.companyId!);
    await recordEdit(tx,ctx,{companyId:ctx.companyId!,entity:'stock_doc',entityId:before.stock_doc_id,action:'cancel',before:{status:'active'},after:{status:'cancelled'}});
   }
   const after=await this.render(tx,ctx,id);
   await recordEdit(tx,ctx,{companyId:ctx.companyId!,entity:'trade_doc',entityId:id,action:action==='cancel'?'cancel':'alter',before,after});
   return after;
  });
 }
 invoice(ctx:RequestCtx,id:string,b:any,key?:string) {
  if(!key||!UUID.test(key)||!UUID.test(id)) throw bad('Invalid document or idempotency key.');
  return withOrgTx(this.db,ctx.orgId,async tx=>{
   const co=await this.posting.lockCompany(tx,ctx);
   const d=await this.render(tx,ctx,id);
   if(!Array.isArray(b?.lines)||!b.lines.length) throw bad('Select lines to invoice.');
   const lines=b.lines.map((l:any)=>{
    const source=d.lines.find(x=>x.id===l.sourceLineId);
    if(!source) throw bad('Choose a line from this document.');
    return {...portion(source.entered as InvoiceLineIn,l.qty),tradeLineId:source.id};
   });
   const a=parseInvoiceInput({...d.entered,type:d.kind==='sales_order'||d.kind==='delivery_note'?'sales':'purchase',date:b.date,dueDate:b.dueDate,supplierInvoiceNo:b.supplierInvoiceNo,supplierInvoiceDate:b.supplierInvoiceDate,lines});
   const result=await this.invoices.createInTx(tx,ctx,co,a,key);
   if(result.created) await recordEdit(tx,ctx,{companyId:ctx.companyId!,entity:'trade_doc',entityId:id,action:'alter',before:d,after:{invoiceId:result.invoice.id,number:result.invoice.number}});
   return result.invoice;
  });
 }
}
