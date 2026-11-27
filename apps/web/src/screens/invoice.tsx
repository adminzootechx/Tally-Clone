import { CalcLineIn, computeInvoice, computeTds, InvoiceCalc, isExport, MoneyError, parseMoney, standardGstRates, stateTaxName, SupplyType, supplyRoute, taxBreakup, toMoneyString } from '@bahi/shared';
import { ChevronDown, Plus, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ApiError, nice, post, today, useGet, usePages } from '../api';
import { Combo, Empty, entryKeys, fig, figOr0, inr, Load, More, Msg, Page, qty, rate, Select, Text, useApp, useLedgerOpts } from '../ui';
import { NewItem, NewLedger } from './masters';
import { CancelButton, useDebounced } from './vouchers';
import { Paper } from './paper';
import { routeText, SUPPLY_NAMES, TaxBreakup } from './tax';
import { STATES } from '@bahi/shared';

type Kind = 'sales' | 'purchase' | 'credit_note' | 'debit_note';
const TITLE: Record<Kind, string> = { sales: 'sales invoice', purchase: 'purchase bill', credit_note: 'credit note', debit_note: 'debit note' };
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);

export function InvoiceList({ kind, side }: { kind: Kind; side: 'sales' | 'purchases' }) {
  const { base, can, go } = useApp();
  const q = usePages(`${base}/invoices?type=${kind}&limit=100`);
  const note = kind === 'credit_note' || kind === 'debit_note';
  return (
    <Page title={side === 'sales' ? 'Sales' : 'Purchases'} actions={can('voucher.create') && <a className="btn pri" href={`#/${side}/new${note ? '/note' : ''}`}><Plus size={18} aria-hidden /> New {TITLE[kind]}</a>}>
      <div className="seg" style={{ justifySelf: 'start' }}>
        <a href={`#/${side}`} aria-current={note ? undefined : 'true'}>{side === 'sales' ? 'Invoices' : 'Bills'}</a><a href={`#/${side}/notes`} aria-current={note ? 'true' : undefined}>{side === 'sales' ? 'Credit notes' : 'Debit notes'}</a>
      </div>
      <div className="sched"><Load q={q}>{(rows) => rows.length ? (
        <div className="tw"><table>
          <thead><tr><th>Date</th><th>Number</th>{kind === 'purchase' && <th className="opt">Supplier bill</th>}<th>Party</th><th className="num opt">Taxable</th><th className="num opt">Tax</th><th className="num">Total</th></tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.id} className={`go ${r.status === 'cancelled' ? 'void' : ''}`} onClick={() => go(`/${side}/${r.id}`)}>
              <td style={{ whiteSpace: 'nowrap' }}>{nice(r.date)}</td><td style={{ whiteSpace: 'nowrap' }}><a href={`#/${side}/${r.id}`} onClick={(e) => e.stopPropagation()}>{r.number}</a>{r.status === 'cancelled' && <span className="stamp">VOID</span>}</td>
              {kind === 'purchase' && <td className="opt">{r.supplierInvoiceNo}</td>}<td className="strike">{r.party}</td><td className="num strike opt">{fig(r.taxable)}</td><td className="num strike opt">{fig(r.tax)}</td><td className="num strike">{fig(r.total)}</td>
            </tr>))}</tbody>
        </table></div>) : <Empty text={`No ${TITLE[kind]}s yet.`} />}</Load><More q={q} /></div>
    </Page>
  );
}

interface L { itemId: string; ledgerId: string; description: string; hsn: string; qty: string; rate: string; disc: string; discAmount: string; gst: string; cess: string; incl: boolean; itc: boolean; more: boolean }

export function Invoice({ kind, id, against, correct }: { kind: Kind; id?: string; against?: string; correct?: string }) {
  const { base } = useApp();
  const old = useGet<any>(id || against || correct ? `${base}/invoices/${id ?? against ?? correct}` : null);
  if (correct) return <Load q={old}>{(v) => (v.entered && v.status === 'active' ? <Entry kind={v.type} fix={v} /> : <Msg kind="bad">This invoice can't be corrected here. <a href={`#/${v.type === 'sales' || v.type === 'credit_note' ? 'sales' : 'purchases'}/${v.id}`}>Back to {v.number}</a></Msg>)}</Load>;
  if (id) return <Load q={old}>{(v) => <Show v={v} reload={old.reload} />}</Load>;
  if (against) return <Load q={old}>{(v) => <Entry kind={kind} from={v} />}</Load>;
  return <Entry kind={kind} />;
}

function Entry({ kind, from, fix }: { kind: Kind; from?: any; fix?: any }) {
  const { base, regs, items, ledgers, groupOf, go, can, reloadMasters } = useApp();
  const outward = kind === 'sales' || kind === 'credit_note', side = outward ? 'sales' : 'purchases';
  const partyFilter = useCallback((_l: any, g: any) => ['sundry_debtor', 'sundry_creditor', 'cash', 'bank'].includes(g?.behavesAs), []);
  const lineFilter = useCallback((_l: any, g: any) => (outward ? g?.nature === 'income' : ['expense', 'asset'].includes(g?.nature) && !g?.behavesAs), [outward]);
  const parties = useLedgerOpts(partyFilter), lineLedgers = useLedgerOpts(lineFilter);
  const itemOpts = useMemo(() => items.filter((i) => i.active).map((i) => ({ id: i.id, label: i.name, note: `${qty(i.gstRate)}%` })), [items]);
  const first = (name: string) => ledgers.find((l) => l.active && groupOf(l)?.name === name)?.id ?? '';
  const defLedger = first(outward ? 'Sales Accounts' : 'Purchase Accounts') || lineLedgers[0]?.id || '';
  const blank = (): L => ({ itemId: '', ledgerId: defLedger, description: '', hsn: '', qty: '', rate: '', disc: '', discAmount: '', gst: '18', cess: '', incl: false, itc: true, more: false });
  const was = fix?.entered;
  const [f, setF] = useState(() => (was ? {
    date: was.date as string, party: was.partyLedgerId as string, reg: (was.gstRegistrationId ?? '') as string, pos: (was.placeOfSupply ?? '') as string, rc: !!was.reverseCharge,
    round: !!was.roundToRupee, no: was.supplierInvoiceNo ?? '', supDate: was.supplierInvoiceDate ?? '', due: was.dueDate ?? '', tds: was.tdsRate ?? '', section: was.tdsSection ?? '', code: was.tdsCode ?? '', narration: was.narration ?? '', supply: (was.supplyType ?? 'regular') as SupplyType,
  } : {
    date: today(), party: from?.partyLedgerId ?? '', reg: from ? from.gstRegistrationId ?? '' : regs[0]?.id ?? '', pos: from?.placeOfSupply ?? '', rc: !!from?.reverseCharge,
    round: kind === 'sales', no: '', supDate: '', due: '', tds: '', section: '', code: '', narration: '', supply: (from?.supplyType ?? 'regular') as SupplyType,
  }));
  const [lines, setLines] = useState<L[]>(() => (was ? was.lines.map((l: any): L => ({
    ...blank(), itemId: l.itemId ?? '', ledgerId: l.ledgerId, description: l.description ?? '', hsn: l.hsn ?? '', qty: l.qty ?? '', rate: (l.qty ? l.rate : l.amount) ?? '',
    disc: l.discountPct ?? '', discAmount: l.discountAmount ?? '', gst: l.gstRate, cess: l.cessRate ?? '', incl: !!l.taxInclusive, itc: l.itcEligible !== false,
  })) : from ? from.lines.map((l: any): L => ({ ...blank(), itemId: l.itemId ?? '', ledgerId: l.ledgerId, description: l.description ?? '', hsn: l.hsn ?? '', qty: qty(l.qty), rate: l.qty ? qty(l.rate) : l.taxable, gst: qty(l.gstRate), cess: Number(l.cessRate) ? qty(l.cessRate) : '', itc: l.itcEligible })) : [blank()]));
  const [err, setErr] = useState<ApiError | null>(null), [busy, setBusy] = useState(false);
  const [make, setMake] = useState<{ what: 'party' | 'item'; i: number; name: string } | null>(null);
  const key = useRef(crypto.randomUUID());
  const up = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }));
  const set = (i: number, p: Partial<L>) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...p } : l)));

  const party = ledgers.find((l) => l.id === f.party), regState = regs.find((r) => r.id === f.reg)?.stateCode;
  const partyState = party?.gstin?.slice(0, 2) ?? party?.partyStateCode ?? undefined;
  const supply: SupplyType = outward && f.reg ? f.supply : 'regular';
  const pos = isExport(supply) ? '' : f.pos || (outward ? partyState ?? regState : regState) || '';
  const supplier = outward ? regState : partyState;
  const routed = supplyRoute(supplier, pos, supply);
  const interState = !!regState && routed.interState;
  const used = lines.filter((l) => l.rate || l.qty);
  const toCalc = (l: L): CalcLineIn => ({ ...(l.qty ? { qty: l.qty, rate: l.rate } : { amount: l.rate }), discountPct: l.disc, discountAmount: l.disc ? undefined : l.discAmount || undefined, gstRate: l.gst || '0', cessRate: l.cess, taxInclusive: l.incl });
  // Same function the server posts from, so the figures on screen are the figures saved.
  const calc = useMemo<InvoiceCalc | null>(() => {
    if (!used.length) return null;
    try { return computeInvoice({ interState, lines: used.map(toCalc), roundToRupee: f.round, reverseCharge: f.rc, untaxed: !routed.taxCharged }); } catch (e) { if (e instanceof MoneyError) return null; throw e; }
  }, [JSON.stringify(used), interState, routed.taxCharged, f.round, f.rc]);
  const body = {
    type: kind, date: f.date, partyLedgerId: f.party, gstRegistrationId: f.reg || undefined, placeOfSupply: isExport(supply) ? undefined : f.pos || undefined, supplyType: supply, reverseCharge: supply === 'regular' && f.rc, roundToRupee: f.round,
    narration: f.narration || undefined, dueDate: f.due || undefined, againstVoucherId: from?.id ?? was?.againstVoucherId, replacesVoucherId: fix?.id,
    ...(kind === 'purchase' ? { supplierInvoiceNo: f.no || undefined, supplierInvoiceDate: f.supDate || undefined, tdsRate: f.tds || undefined, tdsSection: f.tds ? f.section || undefined : undefined, tdsCode: f.tds ? f.code || undefined : undefined } : {}),
    lines: used.map((l) => ({ itemId: l.itemId || undefined, ledgerId: l.ledgerId, description: l.description || undefined, hsn: l.hsn || undefined, ...toCalc(l), itcEligible: l.itc })),
  };
  const ready = !!calc && !!f.party && used.every((l) => l.ledgerId);
  const slow = useDebounced(ready ? body : null, 350);
  const [pre, setPre] = useState<any>(null), [preErr, setPreErr] = useState<ApiError | null>(null);
  useEffect(() => {
    let live = true;
    setPreErr(null);
    if (!slow) { setPre(null); return; }
    post(`${base}/invoices/preview`, slow).then((p) => live && setPre(p), (e) => live && (setPre(null), setPreErr(e)));
    return () => { live = false; };
  }, [slow, base]);
  const pickItem = (i: number, itemId: string) => {
    const it = items.find((x) => x.id === itemId)!;
    set(i, { itemId, hsn: it.hsn ?? '', gst: qty(it.gstRate) || '0', cess: Number(it.cessRate) ? qty(it.cessRate) : '', description: '' });
    if (i === lines.length - 1 && !from) setLines((ls) => [...ls, blank()]);
  };
  const save = async () => {
    if (!ready || busy) return;
    setBusy(true); setErr(null);
    try { const v = await post(`${base}/invoices`, body, key.current); reloadMasters(); go(`/${side}/${v.id}`); } catch (e) { setErr(e as ApiError); setBusy(false); }
  };
  useEffect(() => { document.querySelector<HTMLElement>('#iparty')?.focus(); }, []);
  const shown = err ?? preErr;
  const fe = (k: string) => (shown?.field === k ? shown.message : undefined);
  const lineErr = /^lines\[(\d+)\]/.exec(shown?.field ?? '');
  const tds = calc && f.tds ? (() => { try { return computeTds(calc.totals.taxable, f.tds); } catch { return null; } })() : null;
  const rates = standardGstRates(f.date);
  const rateOpts = [...new Set([...rates, ...lines.map((l) => l.gst).filter(Boolean)])].sort((a, b) => Number(a) - Number(b));
  let n = -1;
  return (
    <Page title={fix ? `Correct ${fix.number}` : `New ${TITLE[kind]}`} lead={fix ? `Saving cancels ${fix.number} and makes a new ${TITLE[kind]} with a new number. If ${fix.number} is in a return you've filed, raise a note instead.` : from ? `Against ${from.number} of ${nice(from.date)}, ${from.party}. Change quantities to what is coming back.` : undefined}
      actions={!from && !fix && <div className="seg">{([['sales', 'Sales', 'F8'], ['purchase', 'Purchase', 'F9']] as const).map(([k, t, fk]) => <a key={k} href={k === 'sales' ? '#/sales/new' : '#/purchases/new'} aria-current={k === kind ? 'true' : undefined}>{t} <span className="kbd desk" style={{ marginLeft: 8 }}>{fk}</span></a>)}</div>}>
      <form className="sched" onKeyDown={entryKeys(save)} onSubmit={(e) => { e.preventDefault(); save(); }}>
        <div className="grid" style={{ padding: 18 }}>
          <div className="field" style={{ gridColumn: 'span 1' }}><label htmlFor="iparty">{outward ? 'Customer' : 'Supplier'}</label>
            <Combo id="iparty" value={f.party} options={parties} invalid={!!fe('partyLedgerId')} onPick={(x) => up({ party: x })} onCreate={can('masters.manage') ? (name) => setMake({ what: 'party', i: 0, name }) : undefined} />
            {fe('partyLedgerId') ? <span className="err">{fe('partyLedgerId')}</span> : party && <span className="hint">{party.gstin ?? 'No GSTIN'}{partyState ? ` · ${STATES[partyState] ?? partyState}` : ''}</span>}</div>
          <Text label="Date" type="date" value={f.date} set={(date) => up({ date })} error={fe('date')} />
          {kind === 'purchase' && <><Text label="Supplier's bill number" value={f.no} set={(no) => up({ no })} error={fe('supplierInvoiceNo')} maxLength={50} /><Text label="Supplier's bill date" type="date" value={f.supDate} set={(supDate) => up({ supDate })} /></>}
          {(kind === 'sales' || kind === 'purchase') && party?.billwise && <Text label="Due date" type="date" value={f.due} set={(due) => up({ due })} hint={party.defaultCreditDays != null ? `Otherwise ${party.defaultCreditDays} days` : undefined} />}
          {regs.length > 0 && <Select label="Your GSTIN" value={f.reg} set={(reg) => up({ reg })} options={[...regs.map((r): [string, string] => [r.id, `${r.label ?? r.stateName} · ${r.gstin}`]), ['', 'No GST']]} />}
          {outward && !!f.reg && (from ? <div className="field"><span className="lbl">Type of supply</span><span>{SUPPLY_NAMES[supply]}, as on {from.number}</span></div>
            : <Select label="Type of supply" value={f.supply} set={(v) => up({ supply: v as SupplyType, ...(v === 'regular' ? {} : { rc: false }) })} options={Object.entries(SUPPLY_NAMES)} />)}
          {regs.length > 0 && (isExport(supply) ? <div className="field"><span className="lbl">Place of supply</span><span>Outside India</span></div>
            : <Select label="Place of supply" value={f.pos} set={(p) => up({ pos: p })} options={[['', pos && !f.pos ? `${STATES[pos] ?? pos} (from party)` : 'From party'], ...Object.entries(STATES).sort((a, b) => a[1].localeCompare(b[1]))]} />)}
        </div>
        {!defLedger && <div style={{ padding: '0 18px 14px' }}><Msg kind="warn">Create {outward ? 'a sales' : 'a purchase'} ledger first, under {outward ? 'Sales Accounts' : 'Purchase Accounts'}. <a href="#/ledgers">Open ledgers</a></Msg></div>}
        {shown && !['partyLedgerId', 'date', 'supplierInvoiceNo'].includes(shown.field ?? '') && <div style={{ padding: '0 18px 14px' }}><Msg kind="bad">{shown.message}</Msg></div>}
        <div className="tw" style={{ borderRadius: 0 }}><table className="lines">
          <thead><tr><th>Item or description</th><th style={{ width: 180 }}>{outward ? 'Income' : 'Expense'} ledger</th><th className="num" style={{ width: 110 }}>Quantity</th><th className="num" style={{ width: 130 }}>Rate</th><th className="num" style={{ width: 84 }}>Disc. %</th><th style={{ width: 92 }}>GST %</th><th className="num" style={{ width: 120 }}>Taxable</th><th className="num" style={{ width: 104 }}>Tax</th><th><span className="sr">More</span></th></tr></thead>
          <tbody>{lines.map((l, i) => {
            const it = items.find((x) => x.id === l.itemId);
            const c = l.rate || l.qty ? calc?.lines[++n] : undefined;
            const tax = c ? toMoneyString(parseMoney(c.cgst).plus(c.sgst).plus(c.igst).plus(c.cess)) : undefined;
            const bad = lineErr && Number(lineErr[1]) === lines.slice(0, i).filter((x) => x.rate || x.qty).length;
            return [
              <tr key={i}>
                <td className="wide" data-l="Item">{l.itemId || !l.description ? <Combo label={`Item, line ${i + 1}`} value={l.itemId} options={itemOpts} invalid={!!bad} placeholder="Item, or type a description" onPick={(x) => pickItem(i, x)} onCreate={(name) => (can('masters.manage') ? setMake({ what: 'item', i, name }) : set(i, { description: name }))} /> : <input className="in" aria-label={`Description, line ${i + 1}`} value={l.description} onChange={(e) => set(i, { description: e.target.value })} />}</td>
                <td className="wide" data-l="Ledger"><select className="in" aria-label={`Ledger, line ${i + 1}`} value={l.ledgerId} onChange={(e) => set(i, { ledgerId: e.target.value })}>{!l.ledgerId && <option value="">Choose</option>}{lineLedgers.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}</select></td>
                <td data-l={`Quantity${it ? ` (${it.unit})` : ''}`}><input className="in num" inputMode="decimal" aria-label={`Quantity, line ${i + 1}`} value={l.qty} placeholder={it?.unit} onChange={(e) => set(i, { qty: e.target.value })} /></td>
                <td data-l={l.qty ? 'Rate' : 'Rate or amount'}><input className="in num" inputMode="decimal" aria-label={`${l.qty ? 'Rate' : 'Rate or amount'}, line ${i + 1}`} value={l.rate} onChange={(e) => set(i, { rate: e.target.value })} /></td>
                <td data-l="Discount %"><input className="in num" inputMode="decimal" aria-label={`Discount percent, line ${i + 1}`} value={l.disc} placeholder={l.discAmount ? `₹${l.discAmount}` : undefined} onChange={(e) => set(i, { disc: e.target.value, discAmount: '' })} /></td>
                <td data-l="GST %"><select className="in" aria-label={`GST rate, line ${i + 1}`} value={l.gst} onChange={(e) => set(i, { gst: e.target.value })} disabled={!f.reg}>{rateOpts.map((r) => <option key={r} value={r}>{r}%</option>)}</select></td>
                <td className="num calc" data-l="Taxable">{figOr0(c?.taxable)}</td><td className="num calc" data-l="Tax">{figOr0(tax)}</td>
                <td className="wide"><div className="row" style={{ gap: 0, flexWrap: 'nowrap' }}><button type="button" className="btn plain icon" aria-expanded={l.more} aria-label={`More for line ${i + 1}`} onClick={() => set(i, { more: !l.more })}><ChevronDown size={17} /></button>
                  <button type="button" className="btn plain icon" disabled={lines.length === 1} aria-label={`Remove line ${i + 1}`} onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}><Trash2 size={17} /></button></div></td>
              </tr>,
              l.more && <tr key={i + 'm'}><td className="wide" colSpan={9}><div className="grid" style={{ paddingBottom: 8 }}>
                <Text label="HSN or SAC" value={l.hsn} set={(hsn) => set(i, { hsn })} maxLength={8} inputMode="numeric" /><Text label="Cess %" inputMode="decimal" value={l.cess} set={(cess) => set(i, { cess })} />
                <label className="check"><input type="checkbox" checked={l.incl} onChange={(e) => set(i, { incl: e.target.checked })} /> Rate includes GST</label>
                {!outward && <label className="check"><input type="checkbox" checked={l.itc} onChange={(e) => set(i, { itc: e.target.checked })} /> Input credit allowed</label>}</div></td></tr>,
            ];
          })}</tbody>
        </table></div>
        <div className="bar"><button type="button" className="btn" onClick={() => setLines((ls) => [...ls, blank()])}><Plus size={17} aria-hidden /> Add line</button>
          <div className="row" style={{ gap: 20 }}><label className="check"><input type="checkbox" checked={f.round} onChange={(e) => up({ round: e.target.checked })} /> Round to the rupee</label>
            {supply === 'regular' && (kind !== 'sales' || f.rc) && <label className="check"><input type="checkbox" checked={f.rc} disabled={!!from} onChange={(e) => up({ rc: e.target.checked })} /> Reverse charge</label>}</div></div>
        <div className="halves" style={{ padding: 18, borderTop: '1px solid var(--rule)' }}>
          <div style={{ display: 'grid', gap: 16 }}>
            <Text label="Narration" value={f.narration} set={(narration) => up({ narration })} maxLength={1000} />
            {kind === 'purchase' && <div className="grid"><Text label="TDS %" inputMode="decimal" value={f.tds} set={(x) => up({ tds: x })} hint="On the taxable value. Leave empty if none." error={fe('tds.rate') ?? fe('tdsRate')} />
              {f.tds && <><Text label="TDS section" value={f.section} set={(x) => up({ section: x.trim() })} maxLength={20} hint="As in the notification" error={fe('tdsSection')} /><Text label="Payment code" value={f.code} set={(x) => up({ code: x.trim() })} maxLength={10} error={fe('tdsCode')} /></>}</div>}
            {pre?.warnings?.map((w: string) => <Msg key={w} kind="warn">{w}</Msg>)}
            {pre && <details><summary style={{ cursor: 'pointer', fontWeight: 600, minHeight: 32 }}>Accounting entries</summary><div className="tw" style={{ marginTop: 8 }}><table><thead><tr><th>Ledger</th><th className="num">Debit</th><th className="num">Credit</th></tr></thead>
              <tbody>{pre.entries.map((e: any, i: number) => <tr key={i}><td>{e.ledgerName}</td><td className="num">{fig(e.dr)}</td><td className="num">{fig(e.cr)}</td></tr>)}</tbody></table></div></details>}
          </div>
          <Totals t={calc?.totals} inter={interState} pos={pos} rc={f.rc} tds={tds} />
        </div>
        {!!f.reg && !!f.party && <div style={{ padding: '0 18px 18px' }}><TaxBreakup interState={interState} pos={pos} route={routeText(supplier, pos, supply, interState)}
          rows={calc ? taxBreakup(calc.lines.map((c, i) => ({ ...c, gstRate: used[i]?.gst || '0' })), interState) : []} /></div>}
        <div className="bar" style={{ justifyContent: 'flex-end' }}><button className="btn pri" data-next disabled={!ready || busy}>{busy ? 'Saving…' : fix ? `Cancel ${fix.number} and save` : `Save ${TITLE[kind]}`} <span className="kbd desk">Ctrl S</span></button></div>
      </form>
      {make?.what === 'party' && <NewLedger name={make.name} group={outward ? 'Sundry Debtors' : 'Sundry Creditors'} onClose={() => setMake(null)} onDone={(l) => { reloadMasters(); up({ party: l.id }); setMake(null); }} />}
      {make?.what === 'item' && <NewItem name={make.name} onClose={() => setMake(null)} onDescribe={() => { set(make.i, { description: make.name, itemId: '' }); setMake(null); }} onDone={(x) => { reloadMasters(); set(make.i, { itemId: x.id, hsn: x.hsn ?? '', gst: qty(x.gstRate) || '0', description: '' }); setMake(null); }} />}
    </Page>
  );
}

function Totals({ t, inter, pos, rc, tds }: { t?: InvoiceCalc['totals']; inter: boolean; pos?: string | null; rc: boolean; tds?: string | null }) {
  return (
    <div className="sched" aria-live="polite"><div className="ln"><span>Taxable value</span><span>{inr(t?.taxable ?? '0')}</span></div>
      {inter ? <div className="ln"><span>IGST</span><span>{inr(t?.igst ?? '0')}</span></div> : <><div className="ln"><span>CGST</span><span>{inr(t?.cgst ?? '0')}</span></div><div className="ln"><span>{stateTaxName(pos)}</span><span>{inr(t?.sgst ?? '0')}</span></div></>}
      {!!Number(t?.cess) && <div className="ln"><span>Cess</span><span>{inr(t!.cess)}</span></div>}
      {rc && <div className="ln due"><span>Reverse charge: tax is not added</span><span /></div>}
      {!!Number(t?.roundOff) && <div className="ln"><span>Round off</span><span>{inr(t!.roundOff)}</span></div>}
      <div className="tot"><span>Total</span><span>{inr(t?.grandTotal ?? '0')}</span></div>
      {tds && Number(tds) > 0 && t && <><div className="ln"><span>Less TDS</span><span>{inr(tds)}</span></div><div className="ln"><span>To pay the supplier</span><span>{inr(toMoneyString(parseMoney(t.grandTotal).minus(tds)))}</span></div></>}</div>
  );
}

function Show({ v, reload }: { v: any; reload: () => void }) {
  const { base, can, company, regs, reloadMasters } = useApp();
  const out = v.type === 'sales' || v.type === 'credit_note', side = out ? 'sales' : 'purchases';
  const reg = regs.find((r) => r.id === v.gstRegistrationId);
  const name = v.type === 'sales' ? (v.reg || Number(v.cgst) || Number(v.igst) ? 'Tax invoice' : 'Invoice') : cap(TITLE[v.type as Kind]);
  // A purchase bill is the supplier's document, so printing it prints this record. The others are ours to send.
  return (
    <>
    {v.type !== 'purchase' && <Paper v={v} />}
    <Page title={`${name} ${v.number}`} lead={<>{nice(v.date)}{v.supplierInvoiceNo ? ` · supplier's bill ${v.supplierInvoiceNo}` : ''}{v.supplyType !== 'regular' && ` · ${SUPPLY_NAMES[v.supplyType as SupplyType]}`}{v.status === 'cancelled' && <span className="stamp">VOID</span>}</>}
      actions={<><button className="btn" onClick={() => print()}>Print</button>
        {v.status === 'active' && can('voucher.create') && (v.type === 'sales' || v.type === 'purchase') && <a className="btn" href={`#/${side}/new/${v.id}`}>{out ? 'Credit note' : 'Debit note'}</a>}
        {v.status === 'active' && v.entered && can('voucher.create') && can('voucher.cancel') && <a className="btn" href={`#/${side}/correct/${v.id}`}>Correct</a>}
        {v.status === 'active' && can('voucher.cancel') && <CancelButton path={`${base}/vouchers/${v.id}/cancel`} what={v.number} onDone={() => { reloadMasters(); reload(); }} />}</>}>
      <div className="halves">
        <div className="panel" style={{ gap: 4 }}><h2>{v.print?.company.name ?? company.name}</h2><span>{reg ? `GSTIN ${reg.gstin}` : 'No GSTIN'}</span><span className="muted">{reg?.stateName}</span></div>
        <div className="panel" style={{ gap: 4 }}><h2>{v.party}</h2><span>{v.partyGstin ? `GSTIN ${v.partyGstin}` : 'No GSTIN'}</span>{v.placeOfSupply && <span className="muted">Place of supply: {STATES[v.placeOfSupply] ?? v.placeOfSupply}{v.reverseCharge ? ' · Reverse charge' : ''}</span>}</div>
      </div>
      <div className="tw"><table>
        <thead><tr><th>Description</th><th>HSN</th><th className="num">Quantity</th><th className="num">Rate</th><th className="num">Discount</th><th className="num">Taxable</th><th className="num">GST %</th>{v.interState ? <th className="num">IGST</th> : <><th className="num">CGST</th><th className="num">{stateTaxName(v.placeOfSupply)}</th></>}</tr></thead>
        <tbody>{v.lines.map((l: any, i: number) => <tr key={i}><td>{l.description ?? '-'}{!l.itcEligible && <span className="muted"> · no credit</span>}</td><td>{l.hsn}</td><td className="num">{qty(l.qty)} {l.qty && l.unit}</td><td className="num">{rate(l.rate)}</td><td className="num">{fig(l.discount)}</td><td className="num">{fig(l.taxable)}</td><td className="num">{qty(l.gstRate)}</td>{v.interState ? <td className="num">{fig(l.igst)}</td> : <><td className="num">{fig(l.cgst)}</td><td className="num">{fig(l.sgst)}</td></>}</tr>)}</tbody>
      </table></div>
      {v.gstRegistrationId && <TaxBreakup rows={v.taxBreakup} interState={v.interState} pos={v.placeOfSupply} route={routeText(reg?.stateCode, v.placeOfSupply, v.supplyType, v.interState)} />}
      <div className="halves">
        <div className="tw"><table><thead><tr><th>Accounting entry</th><th className="num">Debit</th><th className="num">Credit</th></tr></thead><tbody>{v.entries.map((e: any, i: number) => <tr key={i}><td>{e.ledgerName}</td><td className="num">{fig(e.dr)}</td><td className="num">{fig(e.cr)}</td></tr>)}</tbody></table></div>
        <Totals t={{ taxable: v.taxable, cgst: v.cgst, sgst: v.sgst, igst: v.igst, cess: v.cess, tax: '', roundOff: v.roundOff, grandTotal: v.total }} inter={v.interState} pos={v.placeOfSupply} rc={v.reverseCharge} tds={v.tdsAmount} />
      </div>
      {v.replaces && <p className="lead">Corrects <a href={`#/${side}/${v.replaces.id}`}>{v.replaces.number}</a>, which is cancelled.</p>}
      {(v.tdsSection || v.tdsCode) && <p className="lead">TDS{v.tdsSection ? ` section ${v.tdsSection}` : ''}{v.tdsCode ? ` · payment code ${v.tdsCode}` : ''}</p>}
      {v.narration && <p className="lead">{v.narration}</p>}
    </Page>
    </>
  );
}
