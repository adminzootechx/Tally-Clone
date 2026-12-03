import { parseQty } from './gst';
import { parseMoney, toMoneyString } from './money';
export interface LocationMove { itemId:string; warehouseId:string|null; batchId:string|null; qty:string; direction:'in'|'out'; date:string }
export const locationKey=(item:string,warehouse:string|null,batch:string|null)=>`${item}|${warehouse??''}|${batch??''}`;
/** Ordered physical quantities; value-only landed costs are excluded by the caller. */
export function locationBalances(moves:readonly LocationMove[],rejectNegative=false):Map<string,string> {
 const balances=new Map<string,string>();
 for(const m of moves) {
  const key=locationKey(m.itemId,m.warehouseId,m.batchId);
  const before=parseQty(balances.get(key)??'0');
  const next=m.direction==='in'?before.plus(parseQty(m.qty)):before.minus(parseQty(m.qty));
  if(next.isNegative()) {
   if(rejectNegative)throw new Error(`${m.itemId} has insufficient stock in the selected godown/batch on ${m.date}.`);
   throw new Error('Stock balance is negative.');
  }
  balances.set(key,next.toString());
 }
 return balances;
}
export function countAdjustment(actual:string,book:string,valuePerUnit:string) {
 const delta=parseQty(actual).minus(parseQty(book));
 return {direction:delta.isNegative()?'out' as const:'in' as const,qty:delta.abs().toString(),value:toMoneyString(delta.abs().times(parseQty(valuePerUnit)))};
}
export function baseQuantity(qty:string,factor:string) {
 const f=parseQty(factor);if(f.isZero())throw new Error('Conversion factor must be positive.');
 const result=parseQty(qty).times(f);if(result.decimalPlaces()>6)throw new Error('Converted quantity has more than six decimal places.');
 return result.toString();
}
export function reorderNeeded(qty:string,reorder:string):string {
 const n=parseQty(reorder).minus(parseQty(qty));return n.isPositive()?n.toString():'0';
}
export interface DatedPrice { price_list_id:string; item_id:string; valid_from:string; valid_until:string|null; min_qty:string; rate:string }
/** Highest qualifying quantity tier; within a tier the most recent effective date wins. */
export function selectPrice(prices:readonly DatedPrice[],listId:string,itemId:string,date:string,qty:string):string|undefined {
 const q=parseQty(qty);
 const eligible=prices.filter(p=>p.price_list_id===listId&&p.item_id===itemId&&p.valid_from<=date&&(!p.valid_until||p.valid_until>=date)&&parseQty(p.min_qty).lte(q));
 eligible.sort((a,b)=>parseQty(b.min_qty).cmp(parseQty(a.min_qty))||b.valid_from.localeCompare(a.valid_from));
 return eligible[0]?.rate;
}
