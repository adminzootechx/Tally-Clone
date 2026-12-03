import { baseQuantity, selectPrice } from '@bahi/shared';
import { CalcLineIn, computeInvoice, computeTds, InvoiceCalc, isExport, MoneyError, parseMoney, standardGstRates, stateTaxName, SupplyType, supplyRoute, taxBreakup, toMoneyString } from '@bahi/shared';
import { ChevronDown, Plus, Trash2 } from 'lucide-react';
import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ApiError, call, nice, post, today, useGet, usePages } from '../api';
import { Combo, Dialog, Empty, entryKeys, fig, figOr0, inr, Load, More, Msg, Page, qty, rate, Select, Text, useApp, useLedgerOpts } from '../ui';
import { NewItem, NewLedger } from './masters';
import { CancelButton, useDebounced } from './vouchers';
import { Paper } from './paper';
import { routeText, SUPPLY_NAMES, TaxBreakup } from './tax';
import { STATES } from '@bahi/shared';

type Kind = 'sales' | 'purchase' | 'credit_note' | 'debit_note';
const TITLE: Record<Kind, string> = { sales: 'sales invoice', purchase: 'purchase bill', credit_note: 'credit note', debit_note: 'debit note' };
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);

function SalesTabs({ active }: { active: 'invoices' | 'notes' | 'proforma' }) {
  return (
    <div className="seg" style={{ justifySelf: 'start' }}>
      <a href="#/sales" aria-current={active === 'invoices' ? 'true' : undefined}>Invoices</a>
      <a href="#/sales/notes" aria-current={active === 'notes' ? 'true' : undefined}>Credit notes</a>
      <a href="#/sales/orders">Orders</a><a href="#/sales/deliveries">Delivery notes</a>
      <a href="#/sales/proforma" aria-current={active === 'proforma' ? 'true' : undefined}>Proforma</a>
    </div>
  );
}

export function InvoiceList({ kind, side }: { kind: Kind; side: 'sales' | 'purchases' }) {
  const { base, can, go } = useApp();
  const q = usePages(`${base}/invoices?type=${kind}&limit=100`);
  const note = kind === 'credit_note' || kind === 'debit_note';
  return (
    <Page title={side === 'sales' ? 'Sales' : 'Purchases'} actions={can('voucher.create') && <a className="btn pri" href={`#/${side}/new${note ? '/note' : ''}`}><Plus size={18} aria-hidden /> New {TITLE[kind]}</a>}>
      {side === 'sales' ? <SalesTabs active={note ? 'notes' : 'invoices'} /> : (
        <div className="seg" style={{ justifySelf: 'start' }}>
          <a href="#/purchases/orders">Orders</a><a href="#/purchases/receipts">Receipt notes</a><a href="#/purchases" aria-current={note ? undefined : 'true'}>Bills</a><a href="#/purchases/notes" aria-current={note ? 'true' : undefined}>Debit notes</a>
        </div>
      )}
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

export function ProformaList() {
  const { base, can, go } = useApp();
  const q = usePages(`${base}/proforma-invoices?limit=100`);
  return (
    <Page title="Sales" actions={can('voucher.create') && <a className="btn pri" href="#/sales/proforma/new"><Plus size={18} aria-hidden /> New proforma invoice</a>}>
      <SalesTabs active="proforma" />
      <div className="sched"><Load q={q}>{(rows) => rows.length ? (
        <div className="tw"><table>
          <thead><tr><th>Date</th><th>Number</th><th>Party</th><th className="opt">Valid until</th><th className="num opt">Taxable</th><th className="num opt">Tax</th><th className="num">Total</th></tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.id} className={`go ${r.status === 'cancelled' ? 'void' : ''}`} onClick={() => go(`/sales/proforma/${r.id}`)}>
              <td style={{ whiteSpace: 'nowrap' }}>{nice(r.date)}</td>
              <td style={{ whiteSpace: 'nowrap' }}>
                <a href={`#/sales/proforma/${r.id}`} onClick={(e) => e.stopPropagation()}>{r.number}</a>
                {r.status === 'cancelled' && <span className="stamp">VOID</span>}
                {r.status === 'converted' && <span className="stamp ok">{r.convertedNumber ?? 'CONVERTED'}</span>}
              </td>
              <td className="strike">{r.party}</td>
              <td className="opt" style={{ whiteSpace: 'nowrap' }}>{r.validUntil ? nice(r.validUntil) : ''}</td>
              <td className="num strike opt">{fig(r.taxable)}</td><td className="num strike opt">{fig(r.tax)}</td><td className="num strike">{fig(r.total)}</td>
            </tr>))}</tbody>
        </table></div>) : <Empty text="No proforma invoices yet." />}</Load><More q={q} /></div>
    </Page>
  );
}

interface L { warehouseId: string; batchId: string; alternateQty: string; priceListId: string; itemId: string; ledgerId: string; description: string; hsn: string; qty: string; rate: string; disc: string; discAmount: string; gst: string; cess: string; incl: boolean; itc: boolean; more: boolean }

export function Invoice({ kind, id, against, correct, fromProformaId }: { kind: Kind; id?: string; against?: string; correct?: string; fromProformaId?: string }) {
  const { base } = useApp();
  const old = useGet<any>(id || against || correct ? `${base}/invoices/${id ?? against ?? correct}` : fromProformaId ? `${base}/proforma-invoices/${fromProformaId}` : null);
  if (correct) return <Load q={old}>{(v) => (v.entered && v.status === 'active' ? <Entry kind={v.type} fix={v} /> : <Msg kind="bad">This invoice can't be corrected here. <a href={`#/${v.type === 'sales' || v.type === 'credit_note' ? 'sales' : 'purchases'}/${v.id}`}>Back to {v.number}</a></Msg>)}</Load>;
  if (fromProformaId) return <Load q={old}>{(v) => (v.entered && v.status === 'open' ? <Entry kind="sales" fromProforma={v} /> : <Msg kind="bad">This proforma invoice can't be converted. <a href={`#/sales/proforma/${v.id}`}>Back to {v.number}</a></Msg>)}</Load>;
  if (id) return <Load q={old}>{(v) => <Show v={v} reload={old.reload} />}</Load>;
  if (against) return <Load q={old}>{(v) => <Entry kind={kind} from={v} />}</Load>;
  return <Entry kind={kind} />;
}

export function Proforma({ id, edit }: { id?: string; edit?: boolean }) {
  const { base } = useApp();
  const old = useGet<any>(id ? `${base}/proforma-invoices/${id}` : null);
  if (edit) return <Load q={old}>{(v) => (v.entered && v.status === 'open' ? <Entry kind="sales" proforma editProforma={v} /> : <Msg kind="bad">This proforma invoice can't be edited. <a href={`#/sales/proforma/${v.id}`}>Back to {v.number}</a></Msg>)}</Load>;
  if (id) return <Load q={old}>{(v) => <ProformaShow v={v} reload={old.reload} />}</Load>;
  return <Entry kind="sales" proforma />;
}

export function Entry({ kind, from, fix, proforma, editProforma, fromProforma, order }: { kind: Kind; from?: any; fix?: any; proforma?: boolean; editProforma?: any; fromProforma?: any; order?: boolean }) {
  const { base, regs, items, ledgers, groupOf, go, can, reloadMasters } = useApp();
  const inventory = useGet<any>(`${base}/inventory/setup`);
  const outward = kind === 'sales' || kind === 'credit_note', side = outward ? 'sales' : 'purchases';
  const partyFilter = useCallback((_l: any, g: any) => ['sundry_debtor', 'sundry_creditor', 'cash', 'bank'].includes(g?.behavesAs), []);
  const lineFilter = useCallback((_l: any, g: any) => (outward ? g?.nature === 'income' : ['expense', 'asset'].includes(g?.nature) && !g?.behavesAs), [outward]);
  const parties = useLedgerOpts(partyFilter), lineLedgers = useLedgerOpts(lineFilter);
  const itemOpts = useMemo(() => items.filter((i) => i.active).map((i) => ({ id: i.id, label: i.name, note: `${qty(i.gstRate)}%` })), [items]);
  const first = (name: string) => ledgers.find((l) => l.active && groupOf(l)?.name === name)?.id ?? '';
  const defLedger = first(outward ? 'Sales Accounts' : 'Purchase Accounts') || lineLedgers[0]?.id || '';
  const blank = (): L => ({ warehouseId: '', batchId: '', alternateQty: '', priceListId: '', itemId: '', ledgerId: defLedger, description: '', hsn: '', qty: '', rate: '', disc: '', discAmount: '', gst: '18', cess: '', incl: false, itc: true, more: false });
  const was = fix?.entered ?? editProforma?.entered ?? fromProforma?.entered;
  const [f, setF] = useState(() => (was ? {
    date: (fromProforma ? today() : was.date) as string, validUntil: (editProforma?.validUntil ?? was.validUntil ?? '') as string,
    party: was.partyLedgerId as string, reg: (was.gstRegistrationId ?? '') as string, pos: (was.placeOfSupply ?? '') as string, rc: !!was.reverseCharge,
    round: !!was.roundToRupee, no: was.supplierInvoiceNo ?? '', supDate: was.supplierInvoiceDate ?? '', due: (fromProforma?.dueDate ?? was.dueDate ?? '') as string,
    tds: was.tdsRate ?? '', section: was.tdsSection ?? '', code: was.tdsCode ?? '', narration: was.narration ?? '', supply: (was.supplyType ?? 'regular') as SupplyType,
  } : {
    date: today(), validUntil: '', party: from?.partyLedgerId ?? '', reg: from ? from.gstRegistrationId ?? '' : regs[0]?.id ?? '', pos: from?.placeOfSupply ?? '', rc: !!from?.reverseCharge,
    round: kind === 'sales', no: '', supDate: '', due: '', tds: '', section: '', code: '', narration: '', supply: (from?.supplyType ?? 'regular') as SupplyType,
  }));
  const [lines, setLines] = useState<L[]>(() => (was ? was.lines.map((l: any): L => ({
    ...blank(), warehouseId: l.warehouseId ?? '', batchId: l.batchId ?? '', itemId: l.itemId ?? '', ledgerId: l.ledgerId, description: l.description ?? '', hsn: l.hsn ?? '', qty: l.qty ?? '', rate: (l.qty ? l.rate : l.amount) ?? '',
    disc: l.discountPct ?? '', discAmount: l.discountAmount ?? '', gst: l.gstRate, cess: l.cessRate ?? '', incl: !!l.taxInclusive, itc: l.itcEligible !== false,
  })) : from ? from.lines.map((l: any): L => ({ ...blank(), warehouseId: l.warehouseId ?? '', batchId: l.batchId ?? '', itemId: l.itemId ?? '', ledgerId: l.ledgerId, description: l.description ?? '', hsn: l.hsn ?? '', qty: qty(l.qty), rate: l.qty ? qty(l.rate) : l.taxable, gst: qty(l.gstRate), cess: Number(l.cessRate) ? qty(l.cessRate) : '', itc: l.itcEligible })) : [blank()]));
  const [err, setErr] = useState<ApiError | null>(null), [busy, setBusy] = useState(false);
  const [make, setMake] = useState<{ what: 'party' | 'item'; i: number; name: string } | null>(null);
  const key = useRef(crypto.randomUUID());
  const up = (p: Partial<typeof f>) => { setErr(null); setF((x) => ({ ...x, ...p })); };
  const set = (i: number, p: Partial<L>) => { setErr(null); setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...p } : l))); };

  const party = ledgers.find((l) => l.id === f.party), regState = regs.find((r) => r.id === f.reg)?.stateCode;
  const partyState = party?.gstin?.slice(0, 2) ?? party?.partyStateCode ?? undefined;
  const supply: SupplyType = outward && f.reg ? f.supply : 'regular';
  const pos = isExport(supply) ? '' : f.pos || (outward ? partyState ?? regState : regState) || '';
  const supplier = outward ? regState : partyState;
  const routed = supplyRoute(supplier, pos, supply);
  const interState = !!regState && routed.interState;
  const used = lines.filter((l) => l.rate.trim() || l.qty.trim());
  const toCalc = (l: L): CalcLineIn => {
    const q = l.qty.trim(), r = l.rate.trim();
    return {
      ...(q ? { qty: q, rate: r } : { amount: r }),
      discountPct: l.disc.trim(),
      discountAmount: l.disc.trim() ? undefined : l.discAmount.trim() || undefined,
      gstRate: f.reg ? l.gst || '0' : '0',
      cessRate: f.reg ? l.cess.trim() || undefined : undefined,
      taxInclusive: l.incl,
    };
  };
  // Same function the server posts from, so the figures on screen are the figures saved.
  const calc = useMemo<InvoiceCalc | null>(() => {
    if (!used.length) return null;
    try { return computeInvoice({ interState, lines: used.map(toCalc), roundToRupee: f.round, reverseCharge: f.rc, untaxed: !routed.taxCharged }); } catch (e) { if (e instanceof MoneyError) return null; throw e; }
  }, [JSON.stringify(used), interState, routed.taxCharged, f.round, f.rc]);
  const body = proforma ? {
    date: f.date, validUntil: f.validUntil || undefined, partyLedgerId: f.party, gstRegistrationId: f.reg || undefined,
    placeOfSupply: isExport(supply) ? undefined : f.pos || undefined, supplyType: supply, reverseCharge: supply === 'regular' && f.rc,
    roundToRupee: f.round, narration: f.narration || undefined, dueDate: f.due || undefined,
    lines: used.map((l) => ({ warehouseId: l.warehouseId || undefined, batchId: l.batchId || undefined, itemId: l.itemId || undefined, ledgerId: l.ledgerId, description: l.description || undefined, hsn: l.hsn || undefined, ...toCalc(l) })),
  } : {
    type: kind, date: f.date, partyLedgerId: f.party, gstRegistrationId: f.reg || undefined, placeOfSupply: isExport(supply) ? undefined : f.pos || undefined, supplyType: supply, reverseCharge: supply === 'regular' && f.rc, roundToRupee: f.round,
    narration: f.narration || undefined, dueDate: f.due || undefined, againstVoucherId: from?.id ?? was?.againstVoucherId, replacesVoucherId: fix?.id, proformaInvoiceId: fromProforma?.id,
    ...(kind === 'purchase' ? { supplierInvoiceNo: f.no || undefined, supplierInvoiceDate: f.supDate || undefined, tdsRate: f.tds || undefined, tdsSection: f.tds ? f.section || undefined : undefined, tdsCode: f.tds ? f.code || undefined : undefined } : {}),
    lines: used.map((l) => ({ warehouseId: l.warehouseId || undefined, batchId: l.batchId || undefined, itemId: l.itemId || undefined, ledgerId: l.ledgerId, description: l.description || undefined, hsn: l.hsn || undefined, ...toCalc(l), itcEligible: l.itc })),
  };
  const ready = !!calc && !!f.party && used.every((l) => l.ledgerId);
  const slow = useDebounced(ready ? body : null, 350);
  const [pre, setPre] = useState<any>(null), [preErr, setPreErr] = useState<ApiError | null>(null);
  useEffect(() => {
    let live = true;
    setPreErr(null);
    if (!slow) { setPre(null); return; }
    post(`${base}/${proforma ? 'proforma-invoices' : 'invoices'}/preview`, slow).then((p) => live && setPre(p), (e) => live && (setPre(null), setPreErr(e)));
    return () => { live = false; };
  }, [slow, base, proforma]);
  const pickItem = (i: number, itemId: string) => {
    const it = items.find((x) => x.id === itemId)!;
    set(i, { itemId, batchId: '', hsn: it.hsn ?? '', gst: qty(it.gstRate) || '0', cess: Number(it.cessRate) ? qty(it.cessRate) : '', description: '' });
    if (i === lines.length - 1 && !from) setLines((ls) => [...ls, blank()]);
  };
  const save = async () => {
    if (!ready || busy) return;
    setBusy(true); setErr(null);
    try {
      if (order) {
        const v = await post(`${base}/trade-docs`, { ...body, kind: outward ? 'sales_order' : 'purchase_order', expectedDate: f.due || undefined }, key.current);
        go(`/${side}/orders/${v.id}`);
      } else if (proforma) {
        const v = editProforma
          ? await call('PUT', `${base}/proforma-invoices/${editProforma.id}`, body, { 'If-Match': String(editProforma.version) })
          : await post(`${base}/proforma-invoices`, body, key.current);
        go(`/sales/proforma/${v.id}`);
      } else {
        const v = await post(`${base}/invoices`, body, key.current);
        reloadMasters();
        go(`/${side}/${v.id}`);
      }
    } catch (e) { setErr(e as ApiError); setBusy(false); }
  };
  useEffect(() => { document.querySelector<HTMLElement>('#iparty')?.focus(); }, []);
  const shown = err ?? preErr;
  const fe = (k: string) => (shown?.field === k ? shown.message : undefined);
  const lineErr = /^lines\[(\d+)\](?:\.(\w+))?/.exec(shown?.field ?? '');
  const readyHint = !f.party
    ? `Choose a ${outward ? 'customer' : 'supplier'} from the list to save.`
    : !used.length
      ? 'Enter a quantity and rate (or an amount) to save.'
      : !calc
        ? 'Check quantity, rate, or discount values.'
        : !used.every((l) => l.ledgerId)
          ? 'Choose a ledger on every line to save.'
          : '';
  const tds = calc && f.tds ? (() => { try { return computeTds(calc.totals.taxable, f.tds); } catch { return null; } })() : null;
  const rates = standardGstRates(f.date);
  const rateOpts = [...new Set([...rates, ...lines.map((l) => l.gst).filter(Boolean)])].sort((a, b) => Number(a) - Number(b));
  let n = -1;
  const pageTitle = order ? `New ${outward ? 'sales' : 'purchase'} order` : proforma ? (editProforma ? `Edit ${editProforma.number}` : 'New proforma invoice') : fix ? `Correct ${fix.number}` : `New ${TITLE[kind]}`;
  const leadText = order ? 'Orders track commitments. Stock and accounts change only when goods are delivered, received or invoiced.' : proforma
    ? 'A proforma invoice is a quote or payment request. It does not post to the ledger, deduct stock, or enter GST returns until converted to a sales invoice.'
    : fromProforma
      ? `From proforma ${fromProforma.number} of ${nice(fromProforma.date)}. Saving posts the sales invoice and marks ${fromProforma.number} as converted.`
      : fix ? `Saving cancels ${fix.number} and makes a new ${TITLE[kind]} with a new number. If ${fix.number} is in a return you've filed, raise a note instead.`
      : from ? `Against ${from.number} of ${nice(from.date)}, ${from.party}. Change quantities to what is coming back.` : undefined;
  return (
    <Page title={pageTitle} lead={leadText}
      actions={!proforma && !from && !fix && !fromProforma && <div className="seg">{([['sales', 'Sales', 'F8'], ['purchase', 'Purchase', 'F9']] as const).map(([k, t, fk]) => <a key={k} href={k === 'sales' ? '#/sales/new' : '#/purchases/new'} aria-current={k === kind ? 'true' : undefined}>{t} <span className="kbd desk" style={{ marginLeft: 8 }}>{fk}</span></a>)}</div>}>
      <form className="sched" onKeyDown={entryKeys(save)} onSubmit={(e) => { e.preventDefault(); save(); }}>
        <div className="grid" style={{ padding: 18 }}>
          <div className="field" style={{ gridColumn: 'span 1' }}><label htmlFor="iparty">{outward ? 'Customer' : 'Supplier'}</label>
            <Combo id="iparty" value={f.party} options={parties} invalid={!!fe('partyLedgerId')} onPick={(x) => up({ party: x })} onCreate={can('masters.manage') ? (name) => setMake({ what: 'party', i: 0, name }) : undefined} />
            {fe('partyLedgerId') ? <span className="err">{fe('partyLedgerId')}</span> : party && <span className="hint">{party.gstin ?? 'No GSTIN'}{partyState ? ` · ${STATES[partyState] ?? partyState}` : ''}</span>}</div>
          <Text label="Date" type="date" value={f.date} set={(date) => up({ date })} error={fe('date')} />
          {proforma && <Text label="Valid until" type="date" value={f.validUntil} set={(validUntil) => up({ validUntil })} error={fe('validUntil')} hint="Optional expiry date" />}
          {kind === 'purchase' && <><Text label="Supplier's bill number" value={f.no} set={(no) => up({ no })} error={fe('supplierInvoiceNo')} maxLength={50} /><Text label="Supplier's bill date" type="date" value={f.supDate} set={(supDate) => up({ supDate })} /></>}
          {(kind === 'sales' || kind === 'purchase') && (order || party?.billwise) && <Text label={order ? 'Expected delivery date' : 'Due date'} type="date" value={f.due} set={(due) => up({ due })} hint={party?.defaultCreditDays != null ? `Otherwise ${party.defaultCreditDays} days` : undefined} />}
          {regs.length > 0 && <Select label="Your GSTIN" value={f.reg} set={(reg) => up({ reg })} options={[...regs.map((r): [string, string] => [r.id, `${r.label ?? r.stateName} · ${r.gstin}`]), ['', 'No GST']]} />}
          {outward && !!f.reg && (from ? <div className="field"><span className="lbl">Type of supply</span><span>{SUPPLY_NAMES[supply]}, as on {from.number}</span></div>
            : <Select label="Type of supply" value={f.supply} set={(v) => up({ supply: v as SupplyType, ...(v === 'regular' ? {} : { rc: false }) })} options={Object.entries(SUPPLY_NAMES)} />)}
          {regs.length > 0 && (isExport(supply) ? <div className="field"><span className="lbl">Place of supply</span><span>Outside India</span></div>
            : <Select label="Place of supply" value={f.pos} set={(p) => up({ pos: p })} options={[['', pos && !f.pos ? `${STATES[pos] ?? pos} (from party)` : 'From party'], ...Object.entries(STATES).sort((a, b) => a[1].localeCompare(b[1]))]} />)}
        </div>
        {!defLedger && <div style={{ padding: '0 18px 14px' }}><Msg kind="warn">Create {outward ? 'a sales' : 'a purchase'} ledger first, under {outward ? 'Sales Accounts' : 'Purchase Accounts'}. <a href="#/ledgers">Open ledgers</a></Msg></div>}
        {shown && !['partyLedgerId', 'date', 'validUntil', 'supplierInvoiceNo'].includes(shown.field ?? '') && <div style={{ padding: '0 18px 14px' }}><Msg kind="bad">{shown.message}</Msg></div>}
        <div className="tw" style={{ borderRadius: 0 }}><table className="lines">
          <thead><tr><th>Item or description</th><th style={{ width: 180 }}>{outward ? 'Income' : 'Expense'} ledger</th><th className="num" style={{ width: 110 }}>Quantity</th><th className="num" style={{ width: 130 }}>Rate</th><th className="num" style={{ width: 84 }}>Disc. %</th><th style={{ width: 92 }}>GST %</th><th className="num" style={{ width: 120 }}>Taxable</th><th className="num" style={{ width: 104 }}>Tax</th><th><span className="sr">More</span></th></tr></thead>
          <tbody>{lines.map((l, i) => {
            const it = items.find((x) => x.id === l.itemId);
            const c = l.rate.trim() || l.qty.trim() ? calc?.lines[++n] : undefined;
            const tax = c ? toMoneyString(parseMoney(c.cgst).plus(c.sgst).plus(c.igst).plus(c.cess)) : undefined;
            const bad = lineErr && Number(lineErr[1]) === lines.slice(0, i).filter((x) => x.rate.trim() || x.qty.trim()).length;
            const badField = bad ? lineErr[2] : undefined;
            return [
              <tr key={i}>
                <td className="wide" data-l="Item">{l.itemId || !l.description ? <Combo label={`Item, line ${i + 1}`} value={l.itemId} options={itemOpts} invalid={!!bad && (!badField || badField === 'itemId')} placeholder="Item, or type a description" onPick={(x) => pickItem(i, x)} onCreate={(name) => (can('masters.manage') ? setMake({ what: 'item', i, name }) : set(i, { description: name }))} /> : <input className="in" aria-label={`Description, line ${i + 1}`} value={l.description} onChange={(e) => set(i, { description: e.target.value })} />}</td>
                <td className="wide" data-l="Ledger"><select className="in" aria-label={`Ledger, line ${i + 1}`} value={l.ledgerId} aria-invalid={badField === 'ledgerId'} onChange={(e) => set(i, { ledgerId: e.target.value })}>{!l.ledgerId && <option value="">Choose</option>}{lineLedgers.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}</select></td>
                <td data-l={`Quantity${it ? ` (${it.unit})` : ''}`}><input className="in num" inputMode="decimal" aria-label={`Quantity, line ${i + 1}`} value={l.qty} placeholder={it?.unit} aria-invalid={badField === 'qty'} onChange={(e) => set(i, { qty: e.target.value })} /></td>
                <td data-l={l.qty ? 'Rate' : 'Rate or amount'}><input className="in num" inputMode="decimal" aria-label={`${l.qty ? 'Rate' : 'Rate or amount'}, line ${i + 1}`} value={l.rate} aria-invalid={badField === 'rate' || badField === 'amount'} onChange={(e) => set(i, { rate: e.target.value })} /></td>
                <td data-l="Discount %"><input className="in num" inputMode="decimal" aria-label={`Discount percent, line ${i + 1}`} value={l.disc} placeholder={l.discAmount ? `₹${l.discAmount}` : undefined} onChange={(e) => set(i, { disc: e.target.value, discAmount: '' })} /></td>
                <td data-l="GST %"><select className="in" aria-label={`GST rate, line ${i + 1}`} value={f.reg ? l.gst : '0'} onChange={(e) => set(i, { gst: e.target.value })} disabled={!f.reg}>{rateOpts.map((r) => <option key={r} value={r}>{r}%</option>)}</select></td>
                <td className="num calc" data-l="Taxable">{figOr0(c?.taxable)}</td><td className="num calc" data-l="Tax">{figOr0(tax)}</td>
                <td className="wide"><div className="row" style={{ gap: 0, flexWrap: 'nowrap' }}><button type="button" className="btn plain icon" aria-expanded={l.more} aria-label={`More for line ${i + 1}`} onClick={() => set(i, { more: !l.more })}><ChevronDown size={17} /></button>
                  <button type="button" className="btn plain icon" disabled={lines.length === 1} aria-label={`Remove line ${i + 1}`} onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}><Trash2 size={17} /></button></div></td>
              </tr>,
              l.more && <tr key={i + 'm'}><td className="wide" colSpan={9}><div className="grid" style={{ paddingBottom: 8 }}>
                {l.itemId && <>
                  <Select label="Godown" value={l.warehouseId} set={warehouseId => set(i, {warehouseId})} options={ [['', 'Unallocated'], ...(inventory.data?.masters ?? []).filter((m:any)=>m.kind==='warehouse').map((m:any)=>[m.id,m.name] as [string,string])] } />
                  <Select label="Batch" value={l.batchId} set={batchId => set(i, {batchId})} options={ [['', 'No batch'], ...(inventory.data?.batches ?? []).filter((b:any)=>b.item_id===l.itemId).map((b:any)=>[b.id,`${b.name}${b.expires_on?' · '+b.expires_on:''}`] as [string,string])] } />
                  <Select label="Price list" value={l.priceListId} set={priceListId=>set(i,{priceListId})} options={ [['','Choose'],...(inventory.data?.masters??[]).filter((m:any)=>m.kind==='price_list').map((m:any)=>[m.id,m.name] as [string,string])] } />
                  <button type="button" className="btn" onClick={()=>{try{const price=selectPrice(inventory.data?.prices??[],l.priceListId,l.itemId,f.date,l.qty||'0');if(price!==undefined)set(i,{rate:price});else setErr(new ApiError('BAD_REQUEST','No price matches this item, date and quantity.',400));}catch{setErr(new ApiError('BAD_REQUEST','Enter a valid quantity first.',400));}}}>Apply list price</button>
                  {(inventory.data?.settings??[]).find((x:any)=>x.item_id===l.itemId&&x.alternate_unit_id)&&<><Text label="Alternate quantity" value={l.alternateQty} set={alternateQty=>set(i,{alternateQty})} inputMode="decimal"/><button type="button" className="btn" onClick={()=>{try{const setting=inventory.data.settings.find((x:any)=>x.item_id===l.itemId);set(i,{qty:baseQuantity(l.alternateQty,setting.alternate_factor)});}catch{setErr(new ApiError('BAD_REQUEST','Enter a valid alternate quantity.',400));}}}>Convert to {it?.unit}</button></>}
                </>}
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
            {!proforma && pre && <details><summary style={{ cursor: 'pointer', fontWeight: 600, minHeight: 32 }}>Accounting entries</summary><div className="tw" style={{ marginTop: 8 }}><table><thead><tr><th>Ledger</th><th className="num">Debit</th><th className="num">Credit</th></tr></thead>
              <tbody>{pre.entries.map((e: any, i: number) => <tr key={i}><td>{e.ledgerName}</td><td className="num">{fig(e.dr)}</td><td className="num">{fig(e.cr)}</td></tr>)}</tbody></table></div></details>}
          </div>
          <Totals t={calc?.totals} inter={interState} pos={pos} rc={f.rc} tds={tds} />
        </div>
        {!!f.reg && !!f.party && <div style={{ padding: '0 18px 18px' }}><TaxBreakup interState={interState} pos={pos} route={routeText(supplier, pos, supply, interState)}
          rows={calc ? taxBreakup(calc.lines.map((c, i) => ({ ...c, gstRate: used[i]?.gst || '0' })), interState) : []} /></div>}
        <div className="bar" style={{ justifyContent: shown || readyHint ? 'space-between' : 'flex-end' }}>
          {shown ? <Msg kind="bad">{shown.message}</Msg> : readyHint ? <span className="hint">{readyHint}</span> : null}
          <button className="btn pri" data-next disabled={!ready || busy}>{busy ? 'Saving…' : order ? 'Save order' : proforma ? (editProforma ? 'Save changes' : 'Save proforma invoice') : fix ? `Cancel ${fix.number} and save` : `Save ${TITLE[kind]}`} <span className="kbd desk">Ctrl S</span></button>
        </div>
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
        {v.status === 'active' && !v.tradeLinked && v.entered && can('voucher.create') && can('voucher.cancel') && <a className="btn" href={`#/${side}/correct/${v.id}`}>Correct</a>}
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
      {v.fromProforma && <p className="lead">From proforma <a href={`#/sales/proforma/${v.fromProforma.id}`}>{v.fromProforma.number}</a>.</p>}
      {(v.tdsSection || v.tdsCode) && <p className="lead">TDS{v.tdsSection ? ` section ${v.tdsSection}` : ''}{v.tdsCode ? ` · payment code ${v.tdsCode}` : ''}</p>}
      {v.narration && <p className="lead">{v.narration}</p>}
    </Page>
    </>
  );
}

function ProformaShow({ v, reload }: { v: any; reload: () => void }) {
  const { base, can, company, regs, ledgers, go, reloadMasters } = useApp();
  const reg = regs.find((r) => r.id === v.gstRegistrationId);
  const party = ledgers.find((l) => l.id === v.partyLedgerId);
  const [convertOpen, setConvertOpen] = useState(false);
  const canEdit = v.status === 'open' && (can('voucher.alter_any') || can('voucher.alter_own'));
  return (
    <>
    <Paper v={v} />
    <Page title={`Proforma invoice ${v.number}`}
      lead={<>{nice(v.date)}{v.validUntil ? ` · valid until ${nice(v.validUntil)}` : ''}{v.supplyType !== 'regular' && ` · ${SUPPLY_NAMES[v.supplyType as SupplyType]}`}
        {v.status === 'open' && <span className="stamp info">OPEN</span>}
        {v.status === 'converted' && <span className="stamp ok">CONVERTED</span>}
        {v.status === 'cancelled' && <span className="stamp">VOID</span>}</>}
      actions={<><button className="btn" onClick={() => print()}>Print</button>
        {v.status === 'open' && can('voucher.create') && <button className="btn pri" onClick={() => setConvertOpen(true)}>Convert to invoice</button>}
        {canEdit && <a className="btn" href={`#/sales/proforma/${v.id}/edit`}>Edit</a>}
        {v.status === 'open' && can('voucher.cancel') && <CancelButton path={`${base}/proforma-invoices/${v.id}/cancel`} what={v.number} onDone={reload} />}</>}>
      {v.status === 'open' && <Msg kind="warn">Proforma only: not posted to the ledger, does not deduct stock, and is not included in GST returns until converted to a sales invoice.</Msg>}
      {v.convertedVoucher && (
        <Msg kind="good">
          Converted to sales invoice <a href={`#/sales/${v.convertedVoucher.id}`}>{v.convertedVoucher.number}</a> ({nice(v.convertedVoucher.date)}){v.convertedVoucher.status === 'cancelled' ? ' · VOID' : ''}.
        </Msg>
      )}
      <div className="halves">
        <div className="panel" style={{ gap: 4 }}><h2>{v.print?.company.name ?? company.name}</h2><span>{reg ? `GSTIN ${reg.gstin}` : 'No GSTIN'}</span><span className="muted">{reg?.stateName}</span></div>
        <div className="panel" style={{ gap: 4 }}><h2>{v.party}</h2><span>{v.partyGstin ? `GSTIN ${v.partyGstin}` : 'No GSTIN'}</span>{v.placeOfSupply && <span className="muted">Place of supply: {STATES[v.placeOfSupply] ?? v.placeOfSupply}{v.reverseCharge ? ' · Reverse charge' : ''}</span>}</div>
      </div>
      <div className="tw"><table>
        <thead><tr><th>Description</th><th>HSN</th><th className="num">Quantity</th><th className="num">Rate</th><th className="num">Discount</th><th className="num">Taxable</th><th className="num">GST %</th>{v.interState ? <th className="num">IGST</th> : <><th className="num">CGST</th><th className="num">{stateTaxName(v.placeOfSupply)}</th></>}</tr></thead>
        <tbody>{v.lines.map((l: any, i: number) => <tr key={i}><td>{l.description ?? '-'}</td><td>{l.hsn}</td><td className="num">{qty(l.qty)} {l.qty && l.unit}</td><td className="num">{rate(l.rate)}</td><td className="num">{fig(l.discount)}</td><td className="num">{fig(l.taxable)}</td><td className="num">{qty(l.gstRate)}</td>{v.interState ? <td className="num">{fig(l.igst)}</td> : <><td className="num">{fig(l.cgst)}</td><td className="num">{fig(l.sgst)}</td></>}</tr>)}</tbody>
      </table></div>
      {v.gstRegistrationId && <TaxBreakup rows={v.taxBreakup} interState={v.interState} pos={v.placeOfSupply} route={routeText(reg?.stateCode, v.placeOfSupply, v.supplyType, v.interState)} />}
      <div className="halves">
        <div className="panel" style={{ gap: 6 }}>
          <h2>No accounting effect</h2>
          <p className="muted">Converting creates a numbered sales invoice, posts the customer, income and GST entries, and deducts item stock.</p>
          {v.narration && <p>{v.narration}</p>}
        </div>
        <Totals t={{ taxable: v.taxable, cgst: v.cgst, sgst: v.sgst, igst: v.igst, cess: v.cess, tax: '', roundOff: v.roundOff, grandTotal: v.total }} inter={v.interState} pos={v.placeOfSupply} rc={v.reverseCharge} />
      </div>
    </Page>
    {convertOpen && (
      <ConvertDialog
        proforma={v}
        party={party}
        onClose={() => setConvertOpen(false)}
        onDone={(invId) => { setConvertOpen(false); reloadMasters(); go(`/sales/${invId}`); }}
      />
    )}
    </>
  );
}

function ConvertDialog({ proforma, party, onClose, onDone }: { proforma: any; party: any; onClose: () => void; onDone: (id: string) => void }) {
  const { base } = useApp();
  const [date, setDate] = useState(today());
  const [dueDate, setDueDate] = useState<string>(proforma.dueDate ?? '');
  const [narration, setNarration] = useState<string>(proforma.narration ?? '');
  const [err, setErr] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);
  const key = useRef(crypto.randomUUID());

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setErr(null);
    try {
      const inv = await post(`${base}/proforma-invoices/${proforma.id}/convert`, {
        date,
        dueDate: dueDate || null,
        narration: narration || null,
      }, key.current);
      onDone(inv.id);
    } catch (x) { setErr(x as ApiError); setBusy(false); }
  };

  return (
    <Dialog title={`Convert ${proforma.number} to sales invoice`} onClose={onClose}>
      <form style={{ display: 'grid', gap: 16 }} onSubmit={submit}>
        <p className="lead">Creates a posted sales invoice for {proforma.party} ({inr(proforma.total)}), posts accounting and GST entries, and deducts stock.</p>
        {err && !err.field && <Msg kind="bad">{err.message}</Msg>}
        <div className="grid">
          <Text label="Invoice date" type="date" value={date} set={setDate} error={err?.field === 'date' ? err.message : undefined} autoFocus />
          {party?.billwise && <Text label="Due date" type="date" value={dueDate} set={setDueDate} error={err?.field === 'dueDate' ? err.message : undefined} hint={party?.defaultCreditDays != null ? `Otherwise ${party.defaultCreditDays} days` : undefined} />}
        </div>
        <Text label="Narration" value={narration} set={setNarration} maxLength={1000} error={err?.field === 'narration' ? err.message : undefined} />
        <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
          <a className="btn plain" href={`#/sales/new/proforma/${proforma.id}`} onClick={onClose}>Review or edit lines first</a>
          <div className="row">
            <button type="button" className="btn" onClick={onClose}>Close</button>
            <button className="btn pri" disabled={busy}>{busy ? 'Converting…' : 'Create sales invoice'}</button>
          </div>
        </div>
      </form>
    </Dialog>
  );
}
