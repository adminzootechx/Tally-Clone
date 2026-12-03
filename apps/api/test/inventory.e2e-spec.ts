import { INestApplication } from '@nestjs/common';
import { createApp,http } from './helpers';
import { buildGstCo } from './fixtures/gst-co';
let app:INestApplication,c:Awaited<ReturnType<typeof buildGstCo>>,item:string,wh:string,batch:string;
beforeAll(async()=>{app=await createApp();});afterAll(async()=>{await app.close();});
beforeEach(async()=>{
 c=await buildGstCo(app);item=await c.item('Widget','pcs',{openingQty:'10',openingValue:'100.00'});
 wh=(await c.ok('/inventory/masters',{kind:'warehouse',name:'Main'})).id;
 batch=(await c.ok('/inventory/batches',{itemId:item,name:'LOT1',manufacturedOn:'2026-04-01',expiresOn:'2026-06-01'})).id;
});
const movement=(b:object)=>c.ok('/inventory/movements',{kind:'transfer',itemId:item,date:'2026-05-01',toWarehouseId:wh,qty:'4',...b});
const balances=()=>c.get('/inventory/balances?asOf=2026-05-31');
describe('inventory controls',()=>{
 it('transfers value neutrally, prevents location underflow and reverses counts safely',async()=>{
  const tr=await movement({});const b=await balances();expect(b.rows.find((r:any)=>r.warehouseId===wh).qty).toBe('4');
  expect((await c.get('/reports/stock?asOf=2026-05-31')).total).toBe('100.00');
  expect((await c.send('/inventory/movements',{kind:'transfer',itemId:item,date:'2026-05-02',warehouseId:wh,toWarehouseId:null,qty:'5'})).body.error.code).toBe('LOCATION_SHORT');
  const count=await movement({kind:'physical_stock',warehouseId:wh,qty:'3',date:'2026-05-02',rate:'10'});
  expect((await balances()).rows.find((r:any)=>r.warehouseId===wh).qty).toBe('3');
  expect((await c.send(`/stock-docs/${tr.id}/cancel`)).status).toBe(409);
  await c.ok(`/stock-docs/${count.id}/cancel`);await c.ok(`/stock-docs/${tr.id}/cancel`);
  expect((await c.get('/reports/stock?asOf=2026-05-31')).total).toBe('100.00');
 });
 it('links batch receipts and billing, blocks expired sale and wrong-item batches',async()=>{
  const po=await c.ok('/trade-docs',{kind:'purchase_order',date:'2026-05-01',partyLedgerId:c.L.supplier,gstRegistrationId:c.reg,lines:[{itemId:item,ledgerId:c.L.purchases,qty:'5',rate:'10',gstRate:'18'}]});
  const rn=await c.ok('/trade-docs',{kind:'receipt_note',date:'2026-05-02',lines:[{sourceLineId:po.lines[0].id,qty:'5',warehouseId:wh,batchId:batch}]});
  await c.ok(`/trade-docs/${rn.id}/invoice`,{date:'2026-05-03',lines:[{sourceLineId:rn.lines[0].id,qty:'5'}]});
  expect((await balances()).rows.find((r:any)=>r.batchId===batch).qty).toBe('5');
  const sale={type:'sales',date:'2026-06-02',partyLedgerId:c.L.customer,gstRegistrationId:c.reg,lines:[{itemId:item,ledgerId:c.L.sales,qty:'1',rate:'20',gstRate:'18',warehouseId:wh,batchId:batch}]};
  expect((await c.send('/invoices',sale)).body.error.code).toBe('BATCH_EXPIRED');
  await c.ok('/invoices',{...sale,date:'2026-05-04'});
  expect((await balances()).rows.find((r:any)=>r.batchId===batch).qty).toBe('4');
  const otherItem=await c.item('Other','pcs');
  expect((await c.send('/inventory/movements',{kind:'physical_stock',itemId:otherItem,date:'2026-05-02',batchId:batch,qty:'1',rate:'1'})).body.error.code).toBe('BATCH_NOT_FOUND');
 });
 it('saves groups, alternate units, reorder settings and dated prices with company isolation',async()=>{
  const group=await c.ok('/inventory/masters',{kind:'group',name:'Parts'}),unit=await c.ok('/inventory/masters',{kind:'unit',name:'pcs'}),alt=await c.ok('/inventory/masters',{kind:'unit',name:'box'}),prices=await c.ok('/inventory/masters',{kind:'price_list',name:'Wholesale'});
  const r=await http(app).put(`${c.base}/inventory/items/${item}`).set(c.auth).send({groupId:group.id,unitId:unit.id,alternateUnitId:alt.id,alternateFactor:'12',reorderQty:'15'});expect(r.status).toBe(200);
  expect((await balances()).items[0].reorderNeeded).toBe('5');
  await c.ok('/inventory/prices',{itemId:item,priceListId:prices.id,validFrom:'2026-05-01',minQty:'10',rate:'9.50'});
  const other=await buildGstCo(app);
  expect((await other.send('/inventory/batches',{itemId:item,name:'Cross tenant'})).status).toBe(400);
  expect((await other.get('/inventory/setup')).masters).toEqual([]);
  const setup=await c.get('/inventory/setup');expect(setup.prices[0].rate).toBe('9.500000');
 });
});
