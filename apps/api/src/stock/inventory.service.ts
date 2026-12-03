import { locationBalances, LocationMove } from '@bahi/shared';
import { sql, Transaction } from 'kysely';
import { DB } from '../db/database';
import { AppError } from '../common/app-error';
export async function locationHistory(tx:Transaction<DB>,companyId:string,asOf='9999-12-31') {
 const items=await tx.selectFrom('items').select(['id','opening_qty']).where('company_id','=',companyId).execute();
 const {rows}=await sql<LocationMove>`select m.item_id as "itemId",m.warehouse_id as "warehouseId",m.batch_id as "batchId",m.qty::text,
 case when m.kind in ('in','return','produce') then 'in' else 'out' end as direction,to_char(m.date,'YYYY-MM-DD') as date
 from stock_moves m left join vouchers v on v.id=m.voucher_id left join stock_docs d on d.id=m.stock_doc_id
 where m.company_id=${companyId} and m.date<=${asOf}::date and m.kind<>'cost' and coalesce(v.status,d.status)='active'
 order by m.date,m.seq`.execute(tx);
 return [...items.map(i=>({itemId:i.id,warehouseId:null,batchId:null,qty:i.opening_qty,direction:'in' as const,date:'0000-00-00'})),...rows];
}
export async function assertLocations(tx:Transaction<DB>,companyId:string) {
 try{locationBalances(await locationHistory(tx,companyId),true);}catch(e){throw new AppError('LOCATION_SHORT',e instanceof Error?e.message:'Insufficient stock at this location.',409,'lines');}
}
export async function checkLocation(tx:Transaction<DB>,companyId:string,itemId:string,warehouseId:string|undefined|null,batchId:string|undefined|null,date:string,outward:boolean) {
 if(warehouseId){const w=await tx.selectFrom('inventory_masters').select('id').where('company_id','=',companyId).where('id','=',warehouseId).where('kind','=','warehouse').where('active','=',true).executeTakeFirst();if(!w)throw new AppError('WAREHOUSE_NOT_FOUND','Choose an active godown of this company.',400);}
 if(batchId){const b=await tx.selectFrom('stock_batches').select([sql<string>`to_char(expires_on,'YYYY-MM-DD')`.as('expiry'),sql<string>`to_char(manufactured_on,'YYYY-MM-DD')`.as('made')]).where('company_id','=',companyId).where('id','=',batchId).where('item_id','=',itemId).executeTakeFirst();
 if(!b)throw new AppError('BATCH_NOT_FOUND','Choose a batch of this item.',400);
 if(b.made&&date<b.made)throw new AppError('BATCH_DATE','Document date precedes manufacture.',400);
 if(outward&&b.expiry&&date>b.expiry)throw new AppError('BATCH_EXPIRED','This batch has expired. Choose another batch.',409);}
}
