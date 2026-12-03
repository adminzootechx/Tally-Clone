import { useRef, useState } from 'react';
import { baseQuantity, parseQty } from '@bahi/shared';
import { call, post, today, useGet } from '../api';
import { Empty, Load, Msg, Page, qty, Select, Text, useApp } from '../ui';
export function Inventory() {
 const {base,items,can,reloadMasters}=useApp();
 const [date,setDate]=useState(today()),[tab,setTab]=useState('balances'),[error,setError]=useState(''),[message,setMessage]=useState(''),[busy,setBusy]=useState(false);
 const setup=useGet<any>(`${base}/inventory/setup`),balances=useGet<any>(`${base}/inventory/balances?asOf=${date}`);
 const [f,setF]=useState({kind:'warehouse',name:'',itemId:items[0]?.id??'',manufacturedOn:'',expiresOn:'',groupId:'',unitId:'',alternateUnitId:'',alternateFactor:'1',reorderQty:'0',priceListId:'',validFrom:today(),validUntil:'',minQty:'0',rate:'0',warehouseId:'',toWarehouseId:'',batchId:'',qty:'',alternateQty:'',narration:''});
 const up=(v:Partial<typeof f>)=>setF(x=>({...x,...v}));
 const key=useRef(crypto.randomUUID());
 const save=async(path:string,body:object,method='POST')=>{
  if(busy)return;setBusy(true);setError('');setMessage('');
  try{const r=method==='PUT'?await call('PUT',`${base}/inventory/${path}`,body):await post(`${base}/inventory/${path}`,body,key.current);key.current=crypto.randomUUID();setup.reload();balances.reload();reloadMasters();setMessage(r.number?`Saved ${r.number}.`:'Saved.');}
  catch(e){setError(e instanceof Error?e.message:'Could not save.');}finally{setBusy(false);}
 };
 const itemOptions=items.filter(i=>i.kind==='goods').map(i=>[i.id,i.name] as [string,string]);
 return <Page title="Inventory controls" lead="Godowns, batches, stock counts and replenishment.">
  <div className="seg"><a href="#/stock">Items and valuation</a>{['balances','masters','batches','settings','prices','transfer','physical_stock'].map(t=><button className="btn" key={t} aria-pressed={tab===t} onClick={()=>{setTab(t);setError('');setMessage('');}}>{({balances:'Stock by location',masters:'Groups, units and godowns',batches:'Batches',settings:'Item settings',prices:'Price lists',transfer:'Transfer',physical_stock:'Physical count'} as Record<string,string>)[t]}</button>)}</div>
  {error&&<Msg kind="bad">{error}</Msg>}{message&&<Msg kind="good">{message}</Msg>}
  <Load q={setup}>{s=>{
   const opts=(kind:string):[string,string][]=>[['','None / unallocated'],...s.masters.filter((m:any)=>m.kind===kind).map((m:any)=>[m.id,m.name] as [string,string])];
   const masterName=(id:string|null)=>s.masters.find((m:any)=>m.id===id)?.name??'Unallocated';
   const batchName=(id:string|null)=>s.batches.find((m:any)=>m.id===id)?.name??'No batch';
   const itemName=(id:string)=>items.find(i=>i.id===id)?.name??id;
   const itemSelect=<Select label="Item" value={f.itemId} set={v=>up({itemId:v,batchId:''})} options={itemOptions}/>;
   const batchSelect=<Select label="Batch" value={f.batchId} set={v=>up({batchId:v})} options={ [['','No batch'],...s.batches.filter((b:any)=>b.item_id===f.itemId).map((b:any)=>[b.id,`${b.name}${b.expires_on?` · expires ${b.expires_on}`:''}`] as [string,string])]}/>;
   const allowed=['transfer','physical_stock'].includes(tab)?can('voucher.create'):can('masters.manage');
   const saveButton=<button className="btn pri" disabled={busy}>{busy?'Saving…':'Save'}</button>;
   if(tab==='balances')return <><Text label="As of" type="date" value={date} set={setDate}/><Load q={balances}>{b=><><div className="sched tw"><table><thead><tr><th>Item</th><th>Godown</th><th>Batch</th><th>Expiry</th><th className="num">Quantity</th></tr></thead><tbody>{b.rows.map((r:any)=><tr key={`${r.itemId}|${r.warehouseId}|${r.batchId}`}><td>{itemName(r.itemId)}</td><td>{masterName(r.warehouseId)}</td><td>{batchName(r.batchId)}</td><td>{s.batches.find((x:any)=>x.id===r.batchId)?.expires_on??'—'}</td><td className="num">{qty(r.qty)}</td></tr>)}</tbody></table></div><div className="sched"><h2>Reorder list</h2><div className="tw"><table><thead><tr><th>Item</th><th className="num">On hand</th><th className="num">Reorder level</th><th className="num">Required</th></tr></thead><tbody>{b.items.filter((i:any)=>parseQty(i.reorderNeeded).gt(0)).map((i:any)=><tr key={i.id}><td>{i.name}</td><td className="num">{qty(i.qty)}</td><td className="num">{qty(i.reorder_qty)}</td><td className="num">{qty(i.reorderNeeded)}</td></tr>)}</tbody></table></div></div></>}</Load></>;
   return <>{allowed&&<form className="panel trade-actions" onSubmit={e=>{e.preventDefault();
    if(tab==='masters')void save('masters',{kind:f.kind,name:f.name});
    if(tab==='batches')void save('batches',{itemId:f.itemId,name:f.name,manufacturedOn:f.manufacturedOn||undefined,expiresOn:f.expiresOn||undefined});
    if(tab==='settings')void save(`items/${f.itemId}`,f,'PUT');
    if(tab==='prices')void save('prices',{...f,validUntil:f.validUntil||undefined});
    if(tab==='transfer'||tab==='physical_stock')void save('movements',{...f,date,kind:tab});
   }}><div className="trade-fields">
    {tab==='masters'?<><Select label="Type" value={f.kind} set={kind=>up({kind})} options={ [['warehouse','Godown'],['group','Stock group'],['unit','Unit'],['price_list','Price list']]}/><Text label="Name" value={f.name} set={name=>up({name})} required/></>:itemSelect}
    {tab==='batches'&&<><Text label="Batch number" value={f.name} set={name=>up({name})} required/><Text label="Manufactured on" type="date" value={f.manufacturedOn} set={manufacturedOn=>up({manufacturedOn})}/><Text label="Expires on" type="date" value={f.expiresOn} set={expiresOn=>up({expiresOn})}/></>}
    {tab==='settings'&&<><button type="button" className="btn" onClick={()=>{const old=s.settings.find((x:any)=>x.item_id===f.itemId);up({groupId:old?.group_id??'',unitId:old?.unit_id??'',alternateUnitId:old?.alternate_unit_id??'',alternateFactor:old?.alternate_factor??'1',reorderQty:old?.reorder_qty??'0'});}}>Load saved settings</button><Select label="Stock group" value={f.groupId} set={groupId=>up({groupId})} options={opts('group')}/><Select label="Base unit (must match item)" value={f.unitId} set={unitId=>up({unitId})} options={opts('unit')}/><Select label="Alternate unit" value={f.alternateUnitId} set={alternateUnitId=>up({alternateUnitId})} options={opts('unit')}/><Text label="Base units per alternate unit" value={f.alternateFactor} set={alternateFactor=>up({alternateFactor})} inputMode="decimal"/><Text label="Reorder level (base units)" value={f.reorderQty} set={reorderQty=>up({reorderQty})} inputMode="decimal"/></>}
    {tab==='prices'&&<><Select label="Price list" value={f.priceListId} set={priceListId=>up({priceListId})} options={opts('price_list')}/><Text label="Valid from" type="date" value={f.validFrom} set={validFrom=>up({validFrom})}/><Text label="Valid until" type="date" value={f.validUntil} set={validUntil=>up({validUntil})}/><Text label="Minimum quantity" value={f.minQty} set={minQty=>up({minQty})} inputMode="decimal"/><Text label="Rate per base unit" value={f.rate} set={rate=>up({rate})} inputMode="decimal"/></>}
    {(tab==='transfer'||tab==='physical_stock')&&<><Text label="Date" type="date" value={date} set={setDate}/><Select label={tab==='transfer'?'From godown':'Godown'} value={f.warehouseId} set={warehouseId=>up({warehouseId})} options={opts('warehouse')}/>{tab==='transfer'&&<Select label="To godown" value={f.toWarehouseId} set={toWarehouseId=>up({toWarehouseId})} options={opts('warehouse')}/>}{batchSelect}<Text label={tab==='transfer'?'Quantity (base units)':'Counted quantity (base units)'} value={f.qty} set={qty=>up({qty})} inputMode="decimal" required/>{tab==='physical_stock'&&<Text label="Cost per unit for excess stock" value={f.rate} set={rate=>up({rate})} inputMode="decimal"/>}<Text label="Narration" value={f.narration} set={narration=>up({narration})}/></>}
   </div><div className="bar">{saveButton}</div></form>}
   {tab==='masters'&&<div className="sched tw"><table><thead><tr><th>Type</th><th>Name</th></tr></thead><tbody>{s.masters.map((m:any)=><tr key={m.id}><td>{m.kind.replace('_',' ')}</td><td>{m.name}</td></tr>)}</tbody></table></div>}
   {tab==='batches'&&<div className="sched tw"><table><thead><tr><th>Item</th><th>Batch</th><th>Manufactured</th><th>Expiry</th></tr></thead><tbody>{s.batches.map((b:any)=><tr key={b.id}><td>{itemName(b.item_id)}</td><td>{b.name}</td><td>{b.manufactured_on??'—'}</td><td>{b.expires_on??'—'}</td></tr>)}</tbody></table></div>}
   {tab==='settings'&&<div className="sched tw"><table><thead><tr><th>Item</th><th>Group</th><th>Alternate unit</th><th>Factor</th><th>Reorder</th></tr></thead><tbody>{s.settings.map((x:any)=><tr key={x.item_id}><td>{itemName(x.item_id)}</td><td>{masterName(x.group_id)}</td><td>{masterName(x.alternate_unit_id)}</td><td>{qty(x.alternate_factor)}</td><td>{qty(x.reorder_qty)}</td></tr>)}</tbody></table></div>}
   {tab==='prices'&&<div className="sched tw"><table><thead><tr><th>List</th><th>Item</th><th>From</th><th>Until</th><th>Minimum</th><th>Rate</th></tr></thead><tbody>{s.prices.map((p:any)=><tr key={p.id}><td>{masterName(p.price_list_id)}</td><td>{itemName(p.item_id)}</td><td>{p.valid_from}</td><td>{p.valid_until??'—'}</td><td>{qty(p.min_qty)}</td><td>{qty(p.rate)}</td></tr>)}</tbody></table></div>}
   </>;
  }}</Load>
 </Page>;
}
