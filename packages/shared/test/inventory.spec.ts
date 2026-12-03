import {baseQuantity,countAdjustment,locationBalances,locationKey,reorderNeeded,LocationMove} from '../src/inventory';
describe('inventory controls',()=>{
 it('does not borrow stock from another godown or batch',()=>{
  const moves:LocationMove[]=[{itemId:'a',warehouseId:'one',batchId:'lot',qty:'5',direction:'in',date:'2026-01-01'}, {itemId:'a',warehouseId:'two',batchId:'lot',qty:'1',direction:'out',date:'2026-01-02'}];
  expect(()=>locationBalances(moves,true)).toThrow('insufficient');
 });
 it('conserves transfers over generated decimal quantities',()=>{
  for(let n=1;n<500;n++) {
   const qty=`${n}.001`,first:LocationMove={itemId:'a',warehouseId:null,batchId:null,qty,direction:'in',date:'2026-01-01'};
   const result=locationBalances([first,{...first,direction:'out'},{...first,warehouseId:'b'}],true);
   expect(result.get(locationKey('a',null,null))).toBe('0');expect(result.get(locationKey('a','b',null))).toBe(qty);
  }
 });
 it('counts, converts and calculates reorder quantities exactly',()=>{
  expect(countAdjustment('4.1','5','2.50')).toEqual({direction:'out',qty:'0.9',value:'2.25'});
  expect(baseQuantity('0.1','12')).toBe('1.2');expect(reorderNeeded('2.5','5')).toBe('2.5');
  expect(()=>baseQuantity('0.000001','0.000001')).toThrow();
 });
});
import {selectPrice} from '../src/inventory';
it('selects price by date and quantity tier without changing old documents',()=>{
 const p={price_list_id:'p',item_id:'i',valid_from:'2026-01-01',valid_until:null,min_qty:'0',rate:'100'};
 expect(selectPrice([p,{...p,min_qty:'10',rate:'90'},{...p,valid_from:'2026-06-01',rate:'110'}],'p','i','2026-05-01','10')).toBe('90');
 expect(selectPrice([p,{...p,valid_from:'2026-06-01',rate:'110'}],'p','i','2026-05-01','1')).toBe('100');
 expect(selectPrice([p],'p','i','2025-01-01','1')).toBeUndefined();
});
