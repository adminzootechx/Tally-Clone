import { Plus, Trash2 } from 'lucide-react';
import { FormEvent, useMemo, useRef, useState } from 'react';
import { ApiError, call, get, Item, nice, post, today, useGet, usePages } from '../api';
import { formatINR, parseMoney } from '@bahi/shared';
import { Area, Combo, Dialog, drcr, Empty, entryKeys, fig, inr, Load, More, Msg, Page, qty, rate, Select, Text, useApp } from '../ui';
import { STATES } from '@bahi/shared';

const fyStart = (d: string, m: number) => `${Number(d.slice(5, 7)) >= m ? d.slice(0, 4) : Number(d.slice(0, 4)) - 1}-${String(m).padStart(2, '0')}-01`;
export const useFyStart = () => { const { company } = useApp(); return fyStart(today(), company.fyStartMonth); };
const stateOpts = (): [string, string][] => [['', 'Not set'], ...Object.entries(STATES).sort((a, b) => a[1].localeCompare(b[1]))];

export function Ledgers() {
  const { ledgers, groups, groupOf, can, go, reloadMasters } = useApp();
  const [q, setQ] = useState(''), [gid, setGid] = useState(''), [add, setAdd] = useState(false);
  const usedGroups = useMemo(() => groups.filter((g) => ledgers.some((l) => l.groupId === g.id)), [groups, ledgers]);
  const rows = ledgers.filter((l) => l.active && (!q || l.name.toLowerCase().includes(q.toLowerCase())) && (!gid || l.groupId === gid));
  return (
    <Page title="Ledgers" actions={<><a className="btn" href="#/cost-centres">Cost centres</a><a className="btn" href="#/fixed-assets">Fixed assets</a><a className="btn" href="#/currency">Foreign currency</a>{can('masters.manage') && <button className="btn pri" onClick={() => setAdd(true)}><Plus size={18} aria-hidden /> New ledger</button>}</>}>
      <div className="grid" style={{ maxWidth: 640 }}><Text label="Search" type="search" value={q} set={setQ} /><Select label="Group" value={gid} set={setGid} options={[['', 'All groups'], ...usedGroups.map((g): [string, string] => [g.id, g.name])]} /></div>
      <div className="tw">{rows.length ? <table><thead><tr><th>Ledger</th><th className="opt">Group</th><th className="opt">GSTIN</th><th className="num">Balance today</th></tr></thead>
        <tbody>{rows.map((l) => <tr key={l.id} className="go" onClick={() => go('/ledgers/' + l.id)}><td><a href={'#/ledgers/' + l.id} onClick={(e) => e.stopPropagation()}>{l.name}</a></td><td className="opt">{groupOf(l)?.name}</td><td className="opt">{l.gstin}</td><td className="num">{drcr(l.balance)}</td></tr>)}</tbody></table> : <Empty text="No ledger matches." />}</div>
      {add && <NewLedger onClose={() => setAdd(false)} onDone={() => { reloadMasters(); setAdd(false); }} />}
    </Page>
  );
}

export function NewLedger({ name = '', group, onClose, onDone }: { name?: string; group?: string; onClose: () => void; onDone: (l: any) => void }) {
  const { base, groups } = useApp();
  const [f, set] = useState({ name, groupId: groups.find((g) => g.name === (group ?? 'Sundry Debtors'))?.id ?? '', gstin: '', state: '', address: '', limit: '', days: '', opening: '', side: 'dr', last4: '', costs: false, currency: '' });
  const [err, setErr] = useState<ApiError | null>(null), [busy, setBusy] = useState(false);
  const g = groups.find((x) => x.id === f.groupId);
  const party = g?.behavesAs === 'sundry_debtor' || g?.behavesAs === 'sundry_creditor', canOpen = g && (g.nature === 'asset' || g.nature === 'liability');
  const canForeign = party || g?.behavesAs === 'bank' || g?.behavesAs === 'cash';
  const canSplit = g && (g.nature === 'income' || g.nature === 'expense');
  const up = (p: Partial<typeof f>) => set({ ...f, ...p });
  const e = (k: string) => (err?.field === k ? err.message : undefined);
  const save = async (ev?: FormEvent) => {
    ev?.preventDefault();
    setBusy(true); setErr(null);
    try {
      onDone(await post(`${base}/ledgers`, {
        name: f.name, groupId: f.groupId, ...(party ? { gstin: f.gstin || undefined, partyStateCode: f.state || f.gstin.slice(0, 2) || undefined, address: f.address || undefined, ...(g?.behavesAs === 'sundry_debtor' && f.limit ? { creditLimit: f.limit } : {}), billwise: true, defaultCreditDays: f.days ? Number(f.days) : undefined } : {}),
        ...(g?.behavesAs === 'bank' && f.last4 ? { bankAccountNoLast4: f.last4 } : {}), ...(canSplit && f.costs ? { costCentres: true } : {}), ...(canForeign && f.currency ? { currency: f.currency } : {}), ...(canOpen && f.opening && !f.currency ? (f.side === 'dr' ? { openingDr: f.opening } : { openingCr: f.opening }) : {}),
      }));
    } catch (x) { setErr(x as ApiError); setBusy(false); }
  };
  return (
    <Dialog title="New ledger" onClose={onClose}>
      <form style={{ display: 'grid', gap: 16 }} onSubmit={save} onKeyDown={entryKeys(save)} noValidate>
        {err && !err.field && <Msg kind="bad">{err.message}</Msg>}
        <Text label="Name" value={f.name} set={(v) => up({ name: v })} error={e('name')} autoFocus />
        <Select label="Group" value={f.groupId} set={(v) => up({ groupId: v })} options={groups.map((x): [string, string] => [x.id, x.name])} />
        {party && <div className="grid"><Text label="GSTIN" value={f.gstin} set={(v) => up({ gstin: v.toUpperCase() })} error={e('gstin')} maxLength={15} hint="Leave empty if unregistered." />
          <Select label="State" value={f.state || f.gstin.slice(0, 2)} set={(v) => up({ state: v })} options={stateOpts()} /><Text label="Credit days" inputMode="numeric" value={f.days} set={(v) => up({ days: v.replace(/\D/g, '') })} error={e('defaultCreditDays')} /></div>}
        {party && <Area label="Address" value={f.address} set={(v) => up({ address: v })} error={e('address')} maxLength={500} hint="Printed on their invoices." />}
        {g?.behavesAs === 'sundry_debtor' && <Text label="Credit limit" inputMode="decimal" value={f.limit} set={(v) => up({ limit: v })} error={e('creditLimit')} hint="Leave empty for no limit." />}
        {g?.behavesAs === 'bank' && <Text label="Last 4 digits of account number" inputMode="numeric" maxLength={4} value={f.last4} set={(v) => up({ last4: v.replace(/\D/g, '') })} error={e('bankAccountNoLast4')} />}
        {canSplit && <label className="check"><input type="checkbox" checked={f.costs} onChange={(e) => up({ costs: e.target.checked })} /> Split entries by cost centre</label>}
        {canForeign && <Text label="Currency" value={f.currency} set={(v) => up({ currency: v.toUpperCase().replace(/[^A-Z]/g, '') })} error={e('currency')} maxLength={3} placeholder="INR" hint={f.currency && f.currency !== 'INR' ? 'Entries will ask for this currency and a rate. Bring in any opening balance with a journal.' : 'Leave empty for rupees, or enter a code like USD.'} />}
        {canOpen && !f.currency && <div className="grid"><Text label="Opening balance" inputMode="decimal" value={f.opening} set={(v) => up({ opening: v })} error={e('openingDr') ?? e('openingCr')} /><Select label="Side" value={f.side} set={(v) => up({ side: v })} options={[['dr', g?.nature === 'asset' ? 'Debit (they owe us, or we have it)' : 'Debit'], ['cr', g?.nature === 'liability' ? 'Credit (we owe it)' : 'Credit']]} /></div>}
        <div className="row" style={{ justifyContent: 'flex-end' }}><button type="button" className="btn" onClick={onClose}>Close</button><button className="btn pri" data-next disabled={busy || !f.name.trim()}>Save ledger</button></div>
      </form>
    </Dialog>
  );
}

/** The details of a party that its invoices carry. */
function PartyDetails({ l, onClose, onDone }: { l: any; onClose: () => void; onDone: () => void }) {
  const { base, groupOf } = useApp();
  const debtor = groupOf(l)?.behavesAs === 'sundry_debtor';
  const [f, set] = useState({ creditLimit: l.creditLimit ?? '', gstin: l.gstin ?? '', partyStateCode: l.partyStateCode ?? '', address: l.address ?? '' });
  const [err, setErr] = useState<ApiError | null>(null), [busy, setBusy] = useState(false);
  const up = (p: Partial<typeof f>) => set({ ...f, ...p });
  const e = (k: string) => (err?.field === k ? err.message : undefined);
  const save = async (ev: FormEvent) => {
    ev.preventDefault(); setBusy(true); setErr(null);
    try { await call('PATCH', `${base}/ledgers/${l.id}`, debtor ? f : { ...f, creditLimit: undefined }); onDone(); } catch (x) { setErr(x as ApiError); setBusy(false); }
  };
  return (
    <Dialog title={`Details of ${l.name}`} onClose={onClose}>
      <form style={{ display: 'grid', gap: 16 }} onSubmit={save} noValidate>
        {err && !err.field && <Msg kind="bad">{err.message}</Msg>}
        <div className="grid"><Text label="GSTIN" value={f.gstin} set={(v) => up({ gstin: v.toUpperCase().trim() })} error={e('gstin')} maxLength={15} hint="Leave empty if unregistered." />
          <Select label="State" value={f.partyStateCode || f.gstin.slice(0, 2)} set={(v) => up({ partyStateCode: v })} options={stateOpts()} /></div>
        <Area label="Address" value={f.address} set={(v) => up({ address: v })} error={e('address')} maxLength={500} />
        {debtor && <Text label="Credit limit" inputMode="decimal" value={f.creditLimit} set={(v) => up({ creditLimit: v })} error={e('creditLimit')} hint="Leave empty for no limit." />}
        <p className="hint">Invoices already made keep what they had.</p>
        <div className="row" style={{ justifyContent: 'flex-end' }}><button type="button" className="btn" onClick={onClose}>Close</button><button className="btn pri" disabled={busy}>Save details</button></div>
      </form>
    </Dialog>
  );
}

/** Bills still unpaid on the day the books began. */
function OpeningBills({ l, onClose, onDone }: { l: any; onClose: () => void; onDone: () => void }) {
  const { base, company } = useApp();
  const q = useGet<any>(`${base}/ledgers/${l.id}/opening-bills`);
  return (
    <Dialog title={`Opening bills of ${l.name}`} onClose={onClose}>
      <Load q={q}>{(x) => <OpeningForm l={l} was={x} booksFrom={company.booksFrom} onClose={onClose} onDone={onDone} />}</Load>
    </Dialog>
  );
}
function OpeningForm({ l, was, booksFrom, onClose, onDone }: { l: any; was: any; booksFrom: string | null; onClose: () => void; onDone: () => void }) {
  const { base } = useApp();
  const usual = Number(was.opening.cr) ? 'cr' : 'dr';
  const empty = () => ({ billName: '', billDate: booksFrom ?? today(), dueDate: '', amount: '', side: usual });
  const [rows, setRows] = useState<ReturnType<typeof empty>[]>(() => (was.bills.length ? was.bills.map((b: any) => ({ billName: b.billName, billDate: b.billDate, dueDate: b.dueDate ?? '', amount: b.dr || b.cr, side: b.cr ? 'cr' : 'dr' })) : [empty()]));
  const [err, setErr] = useState<ApiError | null>(null), [busy, setBusy] = useState(false);
  const set = (i: number, p: Partial<ReturnType<typeof empty>>) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...p } : r)));
  const used = rows.filter((r) => r.billName.trim() || r.amount);
  const money = (v: string) => { try { return parseMoney(v || '0'); } catch { return parseMoney('0'); } };
  // Signed with debit positive, like the ledger.
  const opening = money(was.opening.dr).minus(money(was.opening.cr));
  const left = used.reduce((a, r) => (r.side === 'dr' ? a.minus(money(r.amount)) : a.plus(money(r.amount))), opening);
  const show = (d: typeof left) => (d.isZero() ? formatINR(d) : `${d.isNegative() ? 'Cr' : 'Dr'} ${formatINR(d.abs())}`);
  const save = async (ev: FormEvent) => {
    ev.preventDefault(); setBusy(true); setErr(null);
    try { await call('PUT', `${base}/ledgers/${l.id}/opening-bills`, { bills: used.map((r) => ({ billName: r.billName, billDate: r.billDate, dueDate: r.dueDate || undefined, [r.side]: r.amount })) }); onDone(); } catch (x) { setErr(x as ApiError); setBusy(false); }
  };
  const at = /^bills\[(\d+)\]/.exec(err?.field ?? '');
  return (
    <form style={{ display: 'grid', gap: 14 }} onSubmit={save} noValidate>
      <p className="hint">Opening balance {show(opening)}. Not broken into bills: {show(left)}. That part stays on account.</p>
      {err && <Msg kind="bad">{at ? `Row ${Number(at[1]) + 1}: ` : ''}{err.message}</Msg>}
      {rows.map((r, i) => <div className="grid" key={i} style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', borderBottom: '1px solid var(--rule-soft)', paddingBottom: 12 }}>
        <Text label="Bill number" value={r.billName} set={(v) => set(i, { billName: v })} maxLength={100} />
        <Text label="Bill date" type="date" value={r.billDate} set={(v) => set(i, { billDate: v })} />
        <Text label="Due date" type="date" value={r.dueDate} set={(v) => set(i, { dueDate: v })} />
        <Text label="Amount" inputMode="decimal" value={r.amount} set={(v) => set(i, { amount: v })} />
        <Select label="Side" value={r.side} set={(v) => set(i, { side: v })} options={[['dr', 'Debit'], ['cr', 'Credit']]} />
        <div style={{ alignSelf: 'end' }}><button type="button" className="btn plain icon" aria-label={`Remove bill ${i + 1}`} onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))}><Trash2 size={17} /></button></div>
      </div>)}
      <div className="row" style={{ justifyContent: 'space-between' }}><button type="button" className="btn" onClick={() => setRows((rs) => [...rs, empty()])}><Plus size={17} aria-hidden /> Add bill</button>
        <div className="row"><button type="button" className="btn" onClick={onClose}>Close</button><button className="btn pri" disabled={busy}>Save opening bills</button></div></div>
    </form>
  );
}

export function Statement({ id }: { id: string }) {
  const { base, ledgers, groupOf, go, can, reloadMasters } = useApp();
  const [edit, setEdit] = useState(false), [opening, setOpening] = useState(false), [flagErr, setFlagErr] = useState('');
  const [from, setFrom] = useState(useFyStart()), [to, setTo] = useState(today());
  const l = ledgers.find((x) => x.id === id);
  const q = useGet<any>(from && to && from <= to ? `${base}/ledgers/${id}/statement?from=${from}&to=${to}` : null);
  if (!l) return <Msg kind="bad">This ledger doesn't exist in this company.</Msg>;
  return (
    <Page title={l.name} lead={<>{groupOf(l)?.name}{l.currency ? ` · kept in ${l.currency}, shown in rupees` : ''}{l.gstin ? ` · GSTIN ${l.gstin}` : ''}</>} actions={<>{can('masters.manage') && ['sundry_debtor', 'sundry_creditor'].includes(groupOf(l)?.behavesAs ?? '') && <button className="btn" onClick={() => setEdit(true)}>Edit details</button>}{can('masters.manage') && (l as any).billwise && !l.currency && <button className="btn" onClick={() => setOpening(true)}>Opening bills</button>}{can('masters.manage') && ['income', 'expense'].includes(groupOf(l)?.nature ?? '') && <button className="btn" onClick={() => call('PATCH', `${base}/ledgers/${l.id}`, { costCentres: !l.costCentres }).then(() => { setFlagErr(''); reloadMasters(); }, (e) => setFlagErr((e as Error).message))}>{l.costCentres ? 'Stop cost centres' : 'Use cost centres'}</button>}<button className="btn" onClick={() => print()}>Print</button></>}>
      {flagErr && <Msg kind="bad">{flagErr}</Msg>}
      {l.costCentres && <p className="hint">Entries to this ledger can be split by cost centre.</p>}
      {opening && <OpeningBills l={l} onClose={() => setOpening(false)} onDone={() => { setOpening(false); reloadMasters(); }} />}
      {edit && <PartyDetails l={l} onClose={() => setEdit(false)} onDone={() => { reloadMasters(); setEdit(false); }} />}
      <div className="grid" style={{ maxWidth: 460 }}><Text label="From" type="date" value={from} set={setFrom} /><Text label="To" type="date" value={to} set={setTo} error={from > to ? 'To must be after From.' : undefined} /></div>
      <div className="sched"><Load q={q}>{(x) => <div className="tw"><table>
        <thead><tr><th>Date</th><th>Particulars</th><th>Voucher</th><th className="num">Debit</th><th className="num">Credit</th><th className="num">Balance</th></tr></thead>
        <tbody><tr><td>{nice(from)}</td><td>Opening balance</td><td /><td /><td /><td className="num">{drcr(x.opening)}</td></tr>
          {x.rows.map((r: any, i: number) => <tr key={i} className="go" onClick={() => go('/vouchers/' + r.voucherId)}><td style={{ whiteSpace: 'nowrap' }}>{nice(r.date)}</td><td>{r.particulars}</td><td style={{ whiteSpace: 'nowrap' }}><a href={'#/vouchers/' + r.voucherId} onClick={(e) => e.stopPropagation()}>{r.typeName} {r.number}</a></td><td className="num">{fig(r.dr)}</td><td className="num">{fig(r.cr)}</td><td className="num">{drcr(r.running)}</td></tr>)}</tbody>
        <tfoot><tr><td colSpan={5}>Closing balance</td><td className="num"><span>{drcr(x.closing)}</span></td></tr></tfoot></table></div>}</Load></div>
    </Page>
  );
}

// ---------- stock ----------
export function Items() {
  const { base, items, can, reloadMasters } = useApp();
  const [asOf, setAsOf] = useState(today()), [add, setAdd] = useState(false);
  const [editing, setEditing] = useState<Item | null>(null);
  const q = useGet<any>(can('report.view') && asOf ? `${base}/reports/stock?asOf=${asOf}` : null);
  return (
    <Page title="Stock" lead="Quantity and value at cost. The total is the closing stock in your Balance Sheet."
      actions={<>{can('voucher.create') && <a className="btn" href="#/stock/journal">Make or adjust stock</a>}{can('masters.manage') && <button className="btn pri" onClick={() => setAdd(true)}><Plus size={18} aria-hidden /> New item</button>}</>}>
      <div style={{ maxWidth: 220 }}><Text label="As at" type="date" value={asOf} set={setAsOf} /></div>
      <a className="btn" href="#/stock/controls">Godowns, batches and inventory controls</a><div className="sched"><Load q={q}>{(x) => x.rows.length || items.length ? <div className="tw"><table>
        <thead><tr><th>Item</th><th className="opt">HSN</th><th className="num opt">GST %</th><th className="opt">Valued by</th><th className="num">Quantity</th><th className="num opt">Cost rate</th><th className="num">Value</th>{can('masters.manage') && <th><span className="sr">Actions</span></th>}</tr></thead>
        <tbody>{items.map((i) => { const r = x.rows.find((y: any) => y.itemId === i.id); return <tr key={i.id}><td>{i.name}{!i.active && <span className="muted"> (inactive)</span>}</td><td className="opt">{i.hsn}</td><td className="num opt">{qty(i.gstRate)}</td><td className="opt">{i.kind === 'service' ? 'Service' : i.valuation === 'fifo' ? 'First in, first out' : 'Average'}</td><td className="num">{r ? `${qty(r.qty)} ${i.unit}` : ''}</td><td className="num opt">{r && Number(r.qty) ? rate(r.rate) : ''}</td><td className="num">{fig(r?.value)}</td>{can('masters.manage') && <td><button type="button" className="btn" onClick={() => setEditing(i)} aria-label={`Edit ${i.name}`}>Edit</button></td>}</tr>; })}</tbody>
        <tfoot><tr><td>Closing stock</td><td className="opt" colSpan={4} /><td /><td className="num"><span>{inr(x.total)}</span></td>{can('masters.manage') && <td />}</tr></tfoot></table></div> : <Empty text="Add the goods and services you buy and sell.">{can('masters.manage') && <button className="btn pri" onClick={() => setAdd(true)}>New item</button>}</Empty>}</Load></div>
      {can('report.view') && <StockHistory onChanged={q.reload} />}
      {add && <NewItem onClose={() => setAdd(false)} onDone={() => { reloadMasters(); q.reload(); setAdd(false); }} />}
      {editing && <NewItem item={editing} onClose={() => setEditing(null)} onDone={() => { reloadMasters(); q.reload(); setEditing(null); }} />}
    </Page>
  );
}

function StockHistory({ onChanged }: { onChanged: () => void }) {
  const { base, can } = useApp();
  const [selected, setSelected] = useState<{ id: string; number: string } | null>(null);
  const [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const q = usePages<{ id: string; date: string; number: string; kind: string; narration: string | null; status: string }>(`${base}/stock-docs?limit=50`);
  const cancel = async () => {
    if (!selected || busy) return;
    setBusy(true); setError('');
    try { await call('POST', `${base}/stock-docs/${selected.id}/cancel`, {}); setSelected(null); q.reload(); onChanged(); }
    catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  };
  return <section className="sched" aria-labelledby="stock-history"><div className="sched-h"><h2 id="stock-history">Stock document history</h2></div>
    <Load q={q}>{(rows) => rows.length ? <><div className="tw"><table><thead><tr><th>Date</th><th>Number</th><th>Type</th><th>Narration</th><th>Status</th>{can('voucher.cancel') && <th><span className="sr">Actions</span></th>}</tr></thead>
      <tbody>{rows.map((d) => <tr key={d.id}><td>{nice(d.date)}</td><td>{d.number}</td><td>{({journal:'Stock journal',landed_cost:'Landed cost',delivery_note:'Delivery note',receipt_note:'Receipt note',transfer:'Transfer',physical_stock:'Physical stock'} as Record<string,string>)[d.kind]}</td><td>{d.narration}</td><td>{d.status === 'cancelled' ? 'Cancelled' : 'Active'}</td>{can('voucher.cancel') && <td>{d.status === 'active' && <button type="button" className="btn" onClick={() => { setError(''); setSelected(d); }} aria-label={`Cancel ${d.number}`}>Cancel</button>}</td>}</tr>)}</tbody></table></div><More q={q} /></> : <Empty text="No stock documents yet." />}</Load>
    {selected && <Dialog title={`Cancel ${selected.number}?`} onClose={() => { if (!busy) setSelected(null); }}>
      <p>Cancel this stock document? Its stock and valuation effects will be reversed. The document will remain in the history.</p>
      {error && <Msg kind="bad">{error}</Msg>}
      <div className="row" style={{ justifyContent: 'flex-end' }}><button type="button" className="btn" disabled={busy} onClick={() => setSelected(null)}>Keep document</button><button type="button" className="btn warn" disabled={busy} onClick={cancel}>{busy ? 'Cancelling…' : 'Cancel document'}</button></div>
    </Dialog>}
  </section>;
}

export function NewItem({ name = '', item, onClose, onDone, onDescribe }: { name?: string; item?: Item; onClose: () => void; onDone: (i: any) => void; onDescribe?: () => void }) {
  const { base } = useApp();
  const [f, set] = useState({ name: item?.name ?? name, kind: item?.kind ?? 'goods', unit: item?.unit ?? 'pcs', hsn: item?.hsn ?? '', gstRate: item?.gstRate ?? '18', cessRate: item?.cessRate ?? '', valuation: item?.valuation ?? 'average', openingQty: item?.openingQty ?? '', openingValue: item?.openingValue ?? '', active: item?.active ?? true });
  const [err, setErr] = useState<ApiError | null>(null), [busy, setBusy] = useState(false);
  const up = (p: Partial<typeof f>) => set({ ...f, ...p });
  const e = (k: string) => (err?.field === k ? err.message : undefined);
  const goods = f.kind === 'goods';
  const save = async (ev?: FormEvent) => {
    ev?.preventDefault();
    setBusy(true); setErr(null);
    try { const body = { ...f, ...(goods ? {} : { openingQty: '', openingValue: '' }) }; onDone(item ? await call('PATCH', `${base}/items/${item.id}`, body) : await post(`${base}/items`, body)); } catch (x) { setErr(x as ApiError); setBusy(false); }
  };
  return (
    <Dialog title={item ? 'Edit item' : 'New item'} onClose={onClose}>
      <form style={{ display: 'grid', gap: 16 }} onSubmit={save} onKeyDown={entryKeys(save)} noValidate>
        {err && !err.field && <Msg kind="bad">{err.message}</Msg>}
        <Text label="Name" value={f.name} set={(v) => up({ name: v })} error={e('name')} autoFocus />
        <div className="grid"><Select label="Kind" value={f.kind} set={(v) => up({ kind: v })} options={[['goods', 'Goods (stock is counted)'], ['service', 'Service']]} /><Text label="Unit" value={f.unit} set={(v) => up({ unit: v })} error={e('unit')} maxLength={12} hint="pcs, kg, g, hour" />
          <Text label={goods ? 'HSN' : 'SAC'} inputMode="numeric" value={f.hsn} set={(v) => up({ hsn: v })} error={e('hsn')} maxLength={8} /><Text label="GST %" inputMode="decimal" value={f.gstRate} set={(v) => up({ gstRate: v })} error={e('gstRate')} />
          {goods && <><Select label="Cost by" value={f.valuation} set={(v) => up({ valuation: v })} options={[['average', 'Average cost'], ['fifo', 'First in, first out']]} /><Text label="Opening quantity" inputMode="decimal" value={f.openingQty} set={(v) => up({ openingQty: v })} error={e('openingQty')} /><Text label="Opening value" inputMode="decimal" value={f.openingValue} set={(v) => up({ openingValue: v })} error={e('openingValue')} /></>}</div>
        {item && <label className="check"><input type="checkbox" checked={f.active} onChange={(e) => up({ active: e.target.checked })} /> Active (available for new entries)</label>}
        <div className="row" style={{ justifyContent: 'flex-end' }}>{onDescribe && <button type="button" className="btn" onClick={onDescribe}>Use as description only</button>}<button type="button" className="btn" onClick={onClose}>Close</button><button className="btn pri" data-next disabled={busy || !f.name.trim()}>Save item</button></div>
      </form>
    </Dialog>
  );
}

export function StockJournal() {
  const { base, items, go } = useApp();
  const opts = useMemo(() => items.filter((i) => i.active && i.kind === 'goods').map((i) => ({ id: i.id, label: i.name, note: i.unit })), [items]);
  const b = () => ({ itemId: '', qty: '' });
  const [date, setDate] = useState(today()), [narration, setN] = useState(''), [cost, setCost] = useState('');
  const [used, setUsed] = useState([b()]), [made, setMade] = useState([b()]);
  const [err, setErr] = useState<ApiError | null>(null), [busy, setBusy] = useState(false);
  const key = useRef(crypto.randomUUID());
  const clean = (xs: typeof used) => xs.filter((x) => x.itemId && x.qty);
  const ok = clean(used).length + clean(made).length > 0;
  const save = async () => {
    if (!ok || busy) return;
    setBusy(true); setErr(null);
    try { await post(`${base}/stock-journals`, { date, narration: narration || undefined, consume: clean(used), produce: clean(made), addCost: clean(made).length ? cost || undefined : undefined }, key.current); go('/stock'); } catch (x) { setErr(x as ApiError); setBusy(false); }
  };
  const table = (title: string, xs: typeof used, set: (v: typeof used) => void) => (
    <div className="sched"><div className="sched-h"><h2>{title}</h2></div><table className="lines"><thead><tr><th>Item</th><th className="num" style={{ width: '30%' }}>Quantity</th><th><span className="sr">Remove</span></th></tr></thead>
      <tbody>{xs.map((x, i) => <tr key={i}><td className="wide" data-l="Item"><Combo label={`${title}, item ${i + 1}`} value={x.itemId} options={opts} onPick={(v) => set(xs.map((y, j) => (j === i ? { ...y, itemId: v } : y)))} /></td>
        <td data-l="Quantity"><input className="in num" inputMode="decimal" aria-label={`${title}, quantity ${i + 1}`} placeholder={items.find((y) => y.id === x.itemId)?.unit} value={x.qty} onChange={(e) => set(xs.map((y, j) => (j === i ? { ...y, qty: e.target.value } : y)))} /></td>
        <td><button type="button" className="btn plain icon" disabled={xs.length === 1} aria-label={`Remove ${i + 1}`} onClick={() => set(xs.filter((_, j) => j !== i))}><Trash2 size={17} /></button></td></tr>)}</tbody></table>
      <div className="bar"><button type="button" className="btn" onClick={() => set([...xs, b()])}><Plus size={17} aria-hidden /> Add item</button></div></div>
  );
  return (
    <Page title="Make or adjust stock" lead="What goes out on the left, what comes in on the right. The items made take the cost of what was used, plus any extra cost. Leave the right side empty to write off a loss.">
      {err && <Msg kind="bad">{err.message}</Msg>}
      <form onKeyDown={entryKeys(save)} onSubmit={(e) => { e.preventDefault(); save(); }} style={{ display: 'grid', gap: 16 }}>
        <div className="panel"><div className="grid"><Text label="Date" type="date" value={date} set={setDate} /><Text label="Extra cost to add" inputMode="decimal" value={cost} set={setCost} hint="Job work or wages already booked as expense." /><Text label="Narration" value={narration} set={setN} maxLength={1000} /></div></div>
        <div className="halves">{table('Used', used, setUsed)}{table('Made', made, setMade)}</div>
        <div className="row" style={{ justifyContent: 'flex-end' }}><button className="btn pri" data-next disabled={!ok || busy}>Save</button></div>
      </form>
    </Page>
  );
}
export { get };
