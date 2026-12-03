import { useRef, useState } from 'react';
import { parseQty } from '@bahi/shared';
import { nice, post, today, useGet } from '../api';
import { Empty, entryKeys, figOr0, Load, Msg, Page, qty, Select, Text, useApp } from '../ui';
import { Entry } from './invoice';

type Kind = 'sales_order'|'purchase_order'|'delivery_note'|'receipt_note';
const names:Record<Kind,string>={sales_order:'Sales order',purchase_order:'Purchase order',delivery_note:'Delivery note',receipt_note:'Receipt note'};
const route=(kind:Kind)=>`/${kind==='sales_order'||kind==='delivery_note'?'sales':'purchases'}/${kind.endsWith('_order')?'orders':kind==='delivery_note'?'deliveries':'receipts'}`;
export function Trade({kind,id}:{kind:Kind;id?:string}) {
 const {base,can}=useApp();
 const [offset,setOffset]=useState(0);
 const q=useGet<any>(`${base}/trade-docs${id&&id!=='new'?`/${id}`:`?kind=${kind}&offset=${offset}`}`);
 if(id==='new') return <Entry kind={kind==='sales_order'?'sales':'purchase'} order />;
 if(id) return <Load q={q}>{d=><TradeShow key={d.id} d={d} reload={q.reload}/>}</Load>;
 const order=kind.endsWith('_order');
 return <Page title={`${names[kind]}s`} lead={order?'Track ordered, fulfilled and pending quantities.':`Create ${names[kind].toLowerCase()}s from an order. Stock moves when the note is saved.`} actions={order&&can('voucher.create')?<a className="btn pri" href={`#${route(kind)}/new`}>New {names[kind].toLowerCase()}</a>:undefined}>
  <TradeTabs kind={kind}/><div className="sched"><Load q={q}>{d=><>{d.rows.length?<div className="tw"><table><thead><tr><th>Date</th><th>Number</th><th>Party</th><th>Status</th><th className="num">Total</th></tr></thead><tbody>{d.rows.map((r:any)=><tr key={r.id}><td>{nice(r.date)}</td><td><a href={`#${route(kind)}/${r.id}`}>{r.number}</a></td><td>{r.party}</td><td>{r.status}</td><td className="num">{figOr0(r.total)}</td></tr>)}</tbody></table></div>:<Empty text="No documents yet."/>}<div className="bar"><button className="btn" disabled={offset===0} onClick={()=>setOffset(Math.max(0,offset-100))}>Previous</button><button className="btn" disabled={d.nextOffset===null} onClick={()=>setOffset(d.nextOffset)}>Next</button></div></>}</Load></div>
 </Page>;
}
function TradeTabs({kind}:{kind:Kind}) {
 const sales=kind==='sales_order'||kind==='delivery_note',side=sales?'sales':'purchases';
 return <div className="seg"><a href={`#/${side}`}>{sales?'Invoices':'Bills'}</a><a href={`#/${side}/orders`} aria-current={kind.endsWith('_order')?'page':undefined}>Orders</a><a href={`#/${side}/${sales?'deliveries':'receipts'}`} aria-current={kind.endsWith('_note')?'page':undefined}>{sales?'Delivery notes':'Receipt notes'}</a></div>;
}
function TradeShow({d,reload}:{d:any;reload:()=>void}) {
 const {base,can,go,reloadMasters}=useApp();
 const kind=d.kind as Kind,order=kind.endsWith('_order'),sales=kind==='sales_order'||kind==='delivery_note';
 const [date,setDate]=useState(today()),[no,setNo]=useState(''),[err,setErr]=useState(''),[busy,setBusy]=useState(false);
 const [selected,setSelected]=useState<Record<string,string>>(()=>Object.fromEntries(d.lines.map((l:any)=>[l.id,qty(l.pendingQty)])));
 const inventory=useGet<any>(`${base}/inventory/setup`);
 const [locations,setLocations]=useState<Record<string,{warehouseId:string;batchId:string}>>({});
 const key=useRef(crypto.randomUUID());
 const act=async(action:'note'|'invoice'|'close'|'cancel')=>{
  if(busy)return;
  if((action==='cancel'||action==='close')&&!window.confirm(action==='cancel'?'Cancel this document?':'Close the unfulfilled balance of this order?'))return;
  setBusy(true);setErr('');
  try {
   const lines=d.lines.filter((l:any)=>selected[l.id]&& !parseQty(selected[l.id]).isZero()).map((l:any)=>({sourceLineId:l.id,qty:selected[l.id],...(action==='note'?locations[l.id]:{})}));
   if(action==='note') {
    const k=sales?'delivery_note':'receipt_note';
    const saved=await post(`${base}/trade-docs`,{kind:k,date,lines},key.current);
    reloadMasters();go(`${route(k)}/${saved.id}`);
   } else if(action==='invoice') {
    const saved=await post(`${base}/trade-docs/${d.id}/invoice`,{date,lines,supplierInvoiceNo:no||undefined},key.current);
    reloadMasters();go(`/${sales?'sales':'purchases'}/${saved.id}`);
   } else {await post(`${base}/trade-docs/${d.id}/${action}`,{});reload();}
  }catch(e){setErr(e instanceof Error?e.message:'Could not save.');}finally{setBusy(false);}
 };
 return <Page title={`${names[kind]} ${d.number}`} lead={`${d.party} · ${nice(d.date)} · ${d.status}`} actions={<button className="btn" onClick={()=>window.print()}>Print</button>}>
  <TradeTabs kind={kind}/>
  {err&&<Msg kind="bad">{err}</Msg>}
  <div className="sched"><div className="tw"><table><thead><tr><th>Item</th><th>Unit</th><th className="num">Quantity</th><th className="num">{order?'Unfulfilled':'Unbilled'}</th><th className="num">Rate</th></tr></thead><tbody>{d.lines.map((l:any)=><tr key={l.id}><td>{l.name}</td><td>{l.unit}</td><td className="num">{qty(l.qty)}</td><td className="num">{qty(l.pendingQty)}</td><td className="num">{l.entered.rate}</td></tr>)}</tbody><tfoot><tr><th colSpan={4}>Document total</th><td className="num">{figOr0(d.total)}</td></tr></tfoot></table></div></div>
  <p className="lead">{order?'This order has no accounting or stock effect.':'Stock has moved. This note is not a tax invoice. Linked billing will not move stock again.'}</p>
  {d.expectedDate&&<p>Expected: {nice(d.expectedDate)}</p>}
  {d.entered.narration&&<p>{d.entered.narration}</p>}
  {d.status==='open'&&can('voucher.create')&&<form className="panel trade-actions" onSubmit={e=>{e.preventDefault();void act(order?'note':'invoice');}} onKeyDown={entryKeys(()=>void act(order?'note':'invoice'))}>
   <h2>{order?'Fulfil this order':'Invoice this note'}</h2><p>Enter a partial quantity, or leave zero to skip a line.</p>
   <div className="trade-fields"><Text label="Date" type="date" value={date} set={setDate}/>{!sales&&<Text label="Supplier bill number (for billing)" value={no} set={setNo}/>}
   {d.lines.filter((l:any)=>!parseQty(l.pendingQty).isZero()).map((l:any)=><div key={l.id}><Text label={`${l.name} (${l.unit})`} inputMode="decimal" value={selected[l.id]??''} set={v=>setSelected(s=>({...s,[l.id]:v}))} hint={`Pending: ${qty(l.pendingQty)}`}/>{order&&<><Select label={`${l.name} godown`} value={locations[l.id]?.warehouseId??''} set={v=>setLocations(x=>({...x,[l.id]:{warehouseId:v,batchId:x[l.id]?.batchId??''}}))} options={ [['','Unallocated'],...(inventory.data?.masters??[]).filter((m:any)=>m.kind==='warehouse').map((m:any)=>[m.id,m.name] as [string,string])] }/><Select label={`${l.name} batch`} value={locations[l.id]?.batchId??''} set={v=>setLocations(x=>({...x,[l.id]:{warehouseId:x[l.id]?.warehouseId??'',batchId:v}}))} options={ [['','No batch'],...(inventory.data?.batches??[]).filter((b:any)=>b.item_id===l.item_id).map((b:any)=>[b.id,b.name] as [string,string])] }/></>}</div>)}</div>
   <div className="bar">{order&&<button className="btn pri" disabled={busy} type="submit">{sales?'Create delivery note':'Create receipt note'}</button>}<button className={`btn ${order?'':'pri'}`} disabled={busy} type="button" onClick={()=>void act('invoice')}>{order?'Invoice directly':sales?'Create sales invoice':'Create purchase bill'}</button></div>
  </form>}
  {d.children.length>0&&<div className="panel"><h2>Linked notes</h2>{d.children.map((x:any)=><p key={x.id}><a href={`#${route(x.kind)}/${x.id}`}>{x.number}</a> · {x.status}</p>)}</div>}
  {d.invoices.length>0&&<div className="panel"><h2>Linked invoices</h2>{d.invoices.map((x:any)=><p key={x.id}><a href={`#/${sales?'sales':'purchases'}/${x.id}`}>{x.number}</a> · {x.status}</p>)}</div>}
  {d.status!=='cancelled'&&can('voucher.cancel')&&<div className="bar trade-actions">{order&&d.status==='open'&&<button className="btn" disabled={busy} onClick={()=>void act('close')}>Short close order</button>}<button className="btn" disabled={busy} onClick={()=>void act('cancel')}>Cancel {names[kind].toLowerCase()}</button></div>}
 </Page>;
}
