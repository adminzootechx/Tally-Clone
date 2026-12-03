import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { createApp, http } from './helpers';
import { buildGstCo } from './fixtures/gst-co';
let app:INestApplication,c:Awaited<ReturnType<typeof buildGstCo>>,item:string;
beforeAll(async()=>{app=await createApp();});afterAll(async()=>{await app.close();});
beforeEach(async()=>{c=await buildGstCo(app);item=await c.item('Widget','pcs');});
const order=(kind='purchase_order',qty='10')=>c.ok('/trade-docs',{kind,date:'2026-05-01',partyLedgerId:kind==='purchase_order'?c.L.supplier:c.L.customer,gstRegistrationId:c.reg,lines:[{itemId:item,ledgerId:kind==='purchase_order'?c.L.purchases:c.L.sales,qty,rate:'100',gstRate:'18'}]});
const note=(d:any,qty:string,kind='receipt_note')=>c.ok('/trade-docs',{kind,date:'2026-05-02',lines:[{sourceLineId:d.lines[0].id,qty}]});
const bill=(d:any,qty:string)=>c.ok(`/trade-docs/${d.id}/invoice`,{date:'2026-05-03',lines:[{sourceLineId:d.lines[0].id,qty}]});
const stock=()=>c.get('/reports/stock?asOf=2026-05-31');
describe('order → note → invoice',()=>{
 it('moves stock on partial receipts only, bills without duplicate stock and tracks pending balances',async()=>{
  const po=await order();expect((await stock()).total).toBe('0.00');
  const rn=await note(po,'4');expect((await stock()).rows[0].qty).toBe('4');
  const inv=await bill(rn,'2');expect((await stock()).rows[0].qty).toBe('4');
  expect((await c.get(`/trade-docs/${po.id}`)).lines[0].pendingQty).toBe('6');
  expect((await c.get(`/trade-docs/${rn.id}`)).lines[0].pendingQty).toBe('2');
  expect((await c.send(`/trade-docs/${rn.id}/cancel`)).body.error.code).toBe('HAS_DEPENDENTS');
  expect((await c.send(`/stock-docs/${rn.stock_doc_id}/cancel`)).body.error.code).toBe('LINKED_DOCUMENT');
  await c.ok(`/vouchers/${inv.id}/cancel`,{});
  expect((await c.get(`/trade-docs/${rn.id}`)).lines[0].pendingQty).toBe('4');
  await c.ok(`/trade-docs/${rn.id}/cancel`,{});
  expect((await stock()).total).toBe('0.00');
  expect((await c.get(`/trade-docs/${po.id}`)).lines[0].pendingQty).toBe('10');
 });
 it('supports direct invoices, partial delivery and no double deduction',async()=>{
  const po=await order();await c.ok(`/trade-docs/${po.id}/invoice`,{date:'2026-05-01',lines:[{sourceLineId:po.lines[0].id,qty:'10'}]});
  const so=await order('sales_order','8'),dn=await note(so,'3','delivery_note');
  expect((await stock()).rows[0].qty).toBe('7');
  await bill(dn,'3');expect((await stock()).rows[0].qty).toBe('7');
  await bill(so,'5');expect((await stock()).rows[0].qty).toBe('2');
  expect((await c.get(`/trade-docs/${so.id}`)).lines[0].pendingQty).toBe('0');
  const excess=await c.send(`/trade-docs/${so.id}/invoice`,{date:'2026-05-03',lines:[{sourceLineId:so.lines[0].id,qty:'1'}]});
  expect(excess.body.error.code).toBe('EXCESS_QUANTITY');
  await c.all('2026-05-31');
 });
 it('serializes concurrent fulfilment and replays idempotent notes',async()=>{
  const po=await order();const b={kind:'receipt_note',date:'2026-05-02',lines:[{sourceLineId:po.lines[0].id,qty:'7'}]};
  const rs=await Promise.all([c.send('/trade-docs',b),c.send('/trade-docs',b)]);
  expect(rs.map(r=>r.status).sort()).toEqual([201,409]);
  const key=randomUUID(),payload={...b,lines:[{sourceLineId:po.lines[0].id,qty:'3'}]};
  const a=await c.send('/trade-docs',payload,key),z=await c.send('/trade-docs',payload,key);
  expect(z.body.data.id).toBe(a.body.data.id);expect((await stock()).rows[0].qty).toBe('10');
 });
 it('rejects wrong companies, backdating, closing fulfilment and stock underflow',async()=>{
  const po=await order(),other=await buildGstCo(app);
  expect((await http(app).get(`${other.base}/trade-docs/${po.id}`).set(other.auth)).status).toBe(404);
  expect((await c.send('/trade-docs',{kind:'receipt_note',date:'2026-04-30',lines:[{sourceLineId:po.lines[0].id,qty:'1'}]})).status).toBe(400);
  await c.ok(`/trade-docs/${po.id}/close`,{});
  expect((await c.send('/trade-docs',{kind:'receipt_note',date:'2026-05-02',lines:[{sourceLineId:po.lines[0].id,qty:'1'}]})).status).toBe(400);
  const so=await order('sales_order');
  expect((await c.send('/trade-docs',{kind:'delivery_note',date:'2026-05-02',lines:[{sourceLineId:so.lines[0].id,qty:'1'}]})).body.error.code).toBe('NEGATIVE_STOCK');
 });
});
