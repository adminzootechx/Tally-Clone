import { costSplitGaps, formatINR, fxValue, parseMoney, toMoneyString } from '@bahi/shared';
import { Check, Plus, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ApiError, call, CostCentres, get, nice, post, today, useGet, usePages } from '../api';
import { Combo, Empty, entryKeys, fig, inr, Load, More, Msg, Page, Text, useApp, useLedgerOpts } from '../ui';
import { VoucherTable } from './home';
import { NewLedger } from './masters';
import { Attachments } from './attachments';
import { DueReminder, RepeatDialog } from './recurring';

const NAMES: Record<string, [string, string]> = { payment: ['Payment', 'F5'], receipt: ['Receipt', 'F6'], contra: ['Contra', 'F4'], journal: ['Journal', 'F7'] };

export function VoucherList() {
  const { base, can, types } = useApp();
  const [type, setType] = useState('');
  const q = usePages(`${base}/vouchers?limit=100&sort=-date${type ? '&typeId=' + type : ''}`);
  return (
    <Page title="Vouchers" actions={<>{(can('voucher.create') || can('voucher.approve')) && <a className="btn" href="#/vouchers/drafts">Drafts and approvals</a>}{(can('voucher.create') || can('report.view')) && <a className="btn" href="#/vouchers/recurring">Recurring</a>}{can('voucher.create') && <a className="btn pri desk" href="#/vouchers/new/payment"><Plus size={18} aria-hidden /> New voucher</a>}</>}>
      {can('voucher.create') && <DueReminder />}
      <div className="seg" role="group" aria-label="Voucher type" style={{ justifySelf: 'start' }}>
        <button aria-pressed={!type} onClick={() => setType('')}>All</button>{types.map((t) => <button key={t.id} aria-pressed={type === t.id} onClick={() => setType(t.id)}>{t.name}</button>)}
      </div>
      <div className="sched"><Load q={q}>{(v) => (v.length ? <><VoucherTable rows={v} /><More q={q} /></> : <Empty text="No vouchers here yet." />)}</Load></div>
    </Page>
  );
}

export function VoucherDrafts({ id, edit }: { id?: string; edit?: boolean }) {
  const { base, can, me, types, ledgers, go } = useApp();
  const q = useGet<any>(id ? `${base}/voucher-drafts/${id}` : `${base}/voucher-drafts`);
  const [reason, setReason] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const act = async (action: 'submit' | 'approve' | 'return' | 'discard', d: any) => {
    setBusy(true); setError('');
    try {
      const r = await call('POST', `${base}/voucher-drafts/${d.id}/${action}`, action === 'return' ? { reason } : {}, { 'If-Match': String(d.version) });
      if (action === 'approve') go('/vouchers/' + r.voucher.id);
      else q.reload();
    } catch (e) { setError((e as Error).message); }
    setBusy(false);
  };
  if (!id) return <Page title="Drafts and approvals" actions={<a className="btn" href="#/vouchers">Vouchers</a>}>
    <Load q={q}>{(rows: any[]) => rows.length ? <div className="tw"><table><thead><tr><th>Date</th><th>Type</th><th>Status</th><th>Maker</th><th>Open</th></tr></thead><tbody>
      {rows.map((d) => <tr key={d.id}><td>{nice(d.body.date)}</td><td>{types.find((t) => t.id === d.body.voucherTypeId)?.name ?? 'Voucher'}</td><td>{d.status === 'pending' ? 'Waiting for approval' : d.status}</td><td>{d.created_by_user_id === me.id ? 'You' : 'Another user'}</td><td><a href={'#/vouchers/drafts/' + d.id}>View draft</a></td></tr>)}
    </tbody></table></div> : <div className="sched"><Empty text="No drafts yet." /></div>}</Load>
  </Page>;
  return <Load q={q}>{(d: any) => {
    const t = types.find((x) => x.id === d.body.voucherTypeId);
    const mine = d.created_by_user_id === me.id;
    if (edit && mine && d.status === 'draft' && t && NAMES[t.baseType]) return <Entry kind={t.baseType} typeId={t.id} draft={d} onSaved={() => undefined} />;
    return <Page title={`${t?.name ?? 'Voucher'} draft`} lead={`${nice(d.body.date)} · ${d.status === 'pending' ? 'Waiting for approval' : d.status}`}
      actions={<a className="btn" href="#/vouchers/drafts">All drafts</a>}>
      {d.return_reason && <Msg kind="warn">Sent back: {d.return_reason}</Msg>}{error && <Msg kind="bad">{error}</Msg>}
      <div className="sched"><div className="tw"><table><thead><tr><th>Ledger</th><th className="num">Debit</th><th className="num">Credit</th></tr></thead><tbody>
        {d.body.lines.map((l: any, i: number) => <tr key={i}><td>{ledgers.find((x) => x.id === l.ledgerId)?.name ?? 'Ledger not found'}</td><td className="num">{fig(l.dr)}</td><td className="num">{fig(l.cr)}</td></tr>)}
      </tbody></table></div></div>
      {d.body.narration && <p>{d.body.narration}</p>}
      <Attachments entity="voucher_draft" id={d.id} canAdd={mine && d.status !== 'posted' && d.status !== 'discarded'} />
      <div className="row">
        {mine && d.status === 'draft' && <><a className="btn" href={'#/vouchers/drafts/' + d.id + '/edit'}>Edit draft</a><button className="btn" disabled={busy} onClick={() => act('submit', d)}>Send for approval</button><button className="btn warn" disabled={busy} onClick={() => act('discard', d)}>Discard</button></>}
        {can('voucher.approve') && !mine && d.status === 'pending' && <><button className="btn pri" disabled={busy} onClick={() => act('approve', d)}>Approve and post</button><Text label="Reason to send back" value={reason} set={setReason} maxLength={500} /><button className="btn" disabled={busy || !reason.trim()} onClick={() => act('return', d)}>Send back</button></>}
        {d.voucher_id && <a className="btn" href={'#/vouchers/' + d.voucher_id}>Open posted voucher</a>}
      </div>
    </Page>;
  }}</Load>;
}

/** One bill reference of a line. A blank amount takes whatever the line has left. */
interface Alloc { kind: 'agst_ref' | 'new_ref' | 'advance' | 'on_account'; billName: string; amount: string; dueDate?: string | null }
/** The original amount of a line on a foreign-currency ledger; its rupees fill the debit or credit box. */
interface FxIn { side: 'dr' | 'cr'; amount: string; rate: string; rateDate?: string; rateSource?: string }
/** Rupees for the line, or blank while the amount or rate can't be read. */
const fxSides = (x: FxIn) => { let v = ''; try { v = fxValue(x.amount, x.rate); } catch { /* still typing */ } return x.side === 'dr' ? { dr: v, cr: '' } : { dr: '', cr: v }; };
/** One share of a line for a cost centre. */
interface Cost { centreId: string; amount: string }
interface Line { ledgerId: string; dr: string; cr: string; bills: Alloc[]; costs: Cost[]; fx?: FxIn; mode: string; chequeNo: string; chequeDate: string; narration: string }
const blank = (): Line => ({ ledgerId: '', dr: '', cr: '', bills: [], costs: [], mode: '', chequeNo: '', chequeDate: '', narration: '' });
/** How money moved on a bank line; the reference box takes the cheque number, UTR or transaction id. */
export const MODES: [string, string][] = [['', 'Mode'], ['neft', 'NEFT'], ['rtgs', 'RTGS'], ['imps', 'IMPS'], ['upi', 'UPI'], ['bank_transfer', 'Bank transfer'], ['cheque', 'Cheque'], ['dd', 'Demand draft'], ['card', 'Card'], ['gateway', 'Payment gateway'], ['cash', 'Cash deposit']];
const modeName = (m: string) => MODES.find(([k]) => k === m)?.[1] ?? m;
const dec = (s: string) => { try { return parseMoney(s || '0'); } catch { return null; } };
const pendingOf = (b: any): string => { const p = b.fxPending ?? b.pending; return Number(p.dr) ? p.dr : p.cr; };
const amt = (cur: string | null | undefined, v: string) => (cur ? `${cur} ${v}` : inr(v));

/**
 * How a line's cost split stands, per category, using the same rule the server posts by. null while an amount can't be read.
 * `short` names the first category that doesn't add up to the line.
 */
function costCheck(l: Line, cc: CostCentres | undefined) {
  const total = dec(l.dr || l.cr), rows = l.costs.filter((c) => c.centreId || c.amount);
  if (!rows.length) return { ok: true, text: '' };
  if (!total || !cc || rows.some((c) => !c.centreId || !dec(c.amount)?.gt(0))) return { ok: false, text: 'Choose a centre and an amount for each share' };
  const cat = (id: string) => cc.centres.find((c) => c.id === id)!.categoryId;
  const gap = costSplitGaps(toMoneyString(total), rows.map((c) => ({ categoryId: cat(c.centreId), amount: toMoneyString(dec(c.amount)!) })))[0];
  if (gap) return { ok: false, text: `${cc.categories.find((k) => k.id === gap.categoryId)?.name}: ${formatINR(gap.allocated)} of ${formatINR(total)} split` };
  return { ok: true, text: 'Split in full' };
}
/** Centres to choose from, by category, nested ones indented. */
function centreOptions(cc: CostCentres) {
  return cc.categories.map((k) => {
    const out: { id: string; label: string }[] = [];
    const walk = (parent: string | null, depth: number) => cc.centres.filter((c) => c.categoryId === k.id && c.parentId === parent && c.active)
      .forEach((c) => { out.push({ id: c.id, label: '\u2003'.repeat(depth) + c.name }); walk(c.id, depth + 1); });
    walk(null, 0);
    return { category: k, centres: out };
  }).filter((g) => g.centres.length);
}

/** What each bill reference comes to, and what of the line is left over. null while an amount can't be read. */
function allocate(l: Line) {
  // Bills of a foreign party are settled in its currency.
  const total = dec(l.fx ? l.fx.amount : l.dr || l.cr);
  const typed = l.bills.map((b) => (b.amount ? dec(b.amount) : null));
  if (!total || l.bills.some((b, i) => b.amount && !typed[i])) return null;
  const used = typed.reduce<ReturnType<typeof parseMoney>>((a, x) => (x ? a.plus(x) : a), parseMoney('0'));
  const open = l.bills.filter((b) => !b.amount).length;
  const spare = total.minus(used);
  const amounts = typed.map((x) => x ?? (open === 1 && spare.gt(0) ? spare : parseMoney('0')));
  const left = total.minus(amounts.reduce((a, x) => a.plus(x), parseMoney('0')));
  return { amounts, left, spare, complete: amounts.every((x) => x.gt(0)) && !left.isNegative() };
}

export function VoucherEntry({ base: kind, id, edit }: { base: string; id?: string; edit?: boolean }) {
  const { base, types, go, reloadMasters, can } = useApp();
  const old = useGet<any>(id ? `${base}/vouchers/${id}` : null);
  const type = id ? types.find((t) => t.id === old.data?.voucherTypeId) : types.find((t) => t.baseType === kind);
  useEffect(() => {
    if (type && ['sales', 'purchase', 'credit_note', 'debit_note'].includes(type.baseType)) go(`/${type.baseType === 'sales' || type.baseType === 'credit_note' ? 'sales' : 'purchases'}/${id}`);
  }, [type, id, go]);
  const editable = can('voucher.alter_any') || can('voucher.alter_own');
  if (id) {
    return <Load q={old}>{(v) => (edit && editable && type && v.status === 'active' && v.source === 'ui'
      ? <Entry key={id} kind={type.baseType} typeId={type.id} was={v} onSaved={() => { reloadMasters(); go('/vouchers/' + id); }} />
      : <Show v={v} typeName={type?.name ?? 'Voucher'} canEdit={editable && v.source === 'ui'} canCancel={can('voucher.cancel')} canReverse={can('voucher.reverse')} onGone={() => { reloadMasters(); old.reload(); }} />)}</Load>;
  }
  if (!type || !NAMES[kind]) return <Msg kind="bad">Choose a voucher type.</Msg>;
  return <Entry key={kind} kind={kind} typeId={type.id} onSaved={(v) => { reloadMasters(); go('/vouchers/' + v.id); }} />;
}

function Entry({ kind, typeId, was, draft, onSaved }: { kind: string; typeId: string; was?: any; draft?: any; onSaved: (v: any) => void }) {
  const { base, ledgers, groupOf, can, reloadMasters, go } = useApp();
  const initial = draft?.body ?? was;
  const [date, setDate] = useState<string>(initial?.date ?? today()), [narration, setNarr] = useState<string>(initial?.narration ?? '');
  const [lines, setLines] = useState<Line[]>(() => (initial ? initial.lines.map((l: any): Line => ({
    ledgerId: l.ledgerId, dr: l.dr, cr: l.cr, mode: l.paymentMode ?? '', chequeNo: l.instrumentNo ?? '', chequeDate: l.instrumentDate ?? '', narration: l.narration ?? '',
    // The unnamed remainder on account is worked out again from the line.
    bills: (l.bills ?? []).filter((b: any) => !(b.kind === 'on_account' && b.billName === 'On Account')).map((b: any): Alloc => ({ kind: b.kind, billName: b.billName ?? '', amount: b.fxAmount ?? b.amount, dueDate: b.dueDate })),
    ...(l.fx ? { fx: { side: l.fx.dr ? 'dr' as const : 'cr' as const, amount: l.fx.dr || l.fx.cr, rate: l.fx.rate, rateDate: l.fx.rateDate, rateSource: l.fx.rateSource } } : {}),
    costs: (l.costs ?? []).map((c: any): Cost => ({ centreId: c.centreId, amount: c.amount })),
  })) : [blank(), blank()]));
  const cc = useGet<CostCentres>(`${base}/cost-centres`).data;
  const [err, setErr] = useState<ApiError | null>(null), [busy, setBusy] = useState(false), [done, setDone] = useState('');
  const [bills, setBills] = useState<Record<string, any[]>>({}), [create, setCreate] = useState<{ i: number; name: string } | null>(null);
  const [saved, setSaved] = useState(0);
  const key = useRef(crypto.randomUUID());
  const all = useLedgerOpts();
  const cashBank = useLedgerOpts(useCallback((_l: any, g: any) => g?.behavesAs === 'bank' || g?.behavesAs === 'cash', []));
  const set = (i: number, p: Partial<Line>) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...p } : l)));
  const led = (x: string) => ledgers.find((l) => l.id === x);
  const side = (f: 'dr' | 'cr') => lines.reduce<ReturnType<typeof parseMoney> | null>((a, l) => { const d = dec(l[f]); return a && d ? a.plus(d) : null; }, parseMoney('0'));
  const dr = side('dr'), cr = side('cr');
  const diff = dr && cr ? dr.minus(cr) : null;
  const used = lines.filter((l) => l.ledgerId && (l.dr || l.cr));
  const ok = !!diff && diff.isZero() && !!dr && dr.gt(0) && used.length >= 2 && used.every((l) => (!l.bills.length || allocate(l)?.complete) && costCheck(l, cc).ok);

  // Open bills of each bill-wise party on the voucher, as they stood without this voucher.
  const parties = [...new Set(lines.map((l) => l.ledgerId).filter((x) => led(x)?.billwise))].sort().join(',');
  useEffect(() => {
    let live = true;
    for (const p of parties ? parties.split(',') : []) {
      get<any[]>(`${base}/ledgers/${p}/open-bills?asOf=${date}${was ? `&excludeVoucherId=${was.id}` : ''}`).then((b) => live && setBills((x) => ({ ...x, [p]: b })), () => undefined);
    }
    return () => { live = false; };
  }, [parties, date, base, was, saved]);

  const pickLedger = (i: number, ledgerId: string) => {
    // The first free amount box is filled with what is still needed to balance.
    const cur = led(ledgerId)?.currency;
    const need = !cur && diff && !lines[i].dr && !lines[i].cr && !diff.isZero() ? (diff.gt(0) ? { cr: toMoneyString(diff) } : { dr: toMoneyString(diff.neg()) }) : {};
    set(i, { ledgerId, ...(ledgerId === lines[i].ledgerId ? {} : { bills: [], costs: [], mode: '', chequeNo: '', chequeDate: '', ...(cur ? { dr: '', cr: '', fx: { side: diff?.gt(0) ? 'cr' as const : 'dr' as const, amount: '', rate: '' } } : lines[i].fx ? { dr: '', cr: '', fx: undefined } : {}) }), ...need });
    if (cur && ledgerId !== lines[i].ledgerId) {
      // Start from the latest saved rate; it stays editable.
      get<any>(`${base}/fx/rates/latest?currency=${cur}&on=${date}`).then((r) => r.rate && setLines((ls) => ls.map((l, j) => {
        if (j !== i || l.ledgerId !== ledgerId || !l.fx || l.fx.rate) return l;
        const fx = { ...l.fx, rate: r.rate, rateDate: r.date, rateSource: r.source };
        return { ...l, fx, ...fxSides(fx) };
      })), () => undefined);
    }
    if (i === lines.length - 1) setLines((ls) => [...ls, blank()]);
  };
  /** A rate typed by hand is no longer the saved one, so its date and source go. */
  const setFx = (i: number, p: Partial<FxIn>) => { const fx = { ...lines[i].fx!, ...('rate' in p ? { rateDate: undefined, rateSource: undefined } : {}), ...p }; set(i, { fx, ...fxSides(fx) }); };
  const setBill = (i: number, k: number, p: Partial<Alloc>) => set(i, { bills: lines[i].bills.map((b, j) => (j === k ? { ...b, ...p } : b)) });
  /** Picking an open bill on an empty line fills the line with what is pending. */
  const pickBill = (i: number, k: number, value: string) => {
    const l = lines[i];
    if (!value.startsWith('a:')) { setBill(i, k, { kind: value as Alloc['kind'], billName: '', dueDate: undefined }); return; }
    const b = (bills[l.ledgerId] ?? []).find((x) => x.billName === value.slice(2));
    const fxFill = b && l.fx && !l.fx.amount && l.bills.length === 1 ? { ...l.fx, side: Number((b.fxPending ?? b.pending).dr) ? 'cr' as const : 'dr' as const, amount: pendingOf(b) } : null;
    const fill = fxFill ? { fx: fxFill, ...fxSides(fxFill) } : b && !l.fx && !l.dr && !l.cr && l.bills.length === 1 ? (Number(b.pending.dr) ? { cr: b.pending.dr } : { dr: b.pending.cr }) : {};
    // Never more than is pending: a bigger line leaves the rest for another bill or on account.
    const spare = allocate({ ...l, bills: l.bills.filter((_, j) => j !== k) })?.left;
    const amount = b && spare && spare.gt(0) ? toMoneyString(spare.lt(parseMoney(pendingOf(b))) ? spare : parseMoney(pendingOf(b))) : '';
    set(i, { ...fill, bills: l.bills.map((x, j) => (j === k ? { kind: 'agst_ref', billName: value.slice(2), amount } : x)) });
  };

  const body = () => ({
    voucherTypeId: typeId, date, narration: narration || undefined, ...(initial?.partyLedgerId ? { partyLedgerId: initial.partyLedgerId } : {}),
    lines: used.map((l) => {
      const a = l.bills.length ? allocate(l)! : null;
      const refs = a ? [
        ...l.bills.map((b, k) => ({ kind: b.kind, billName: b.billName.trim() || undefined, dueDate: b.dueDate || undefined, amount: toMoneyString(a.amounts[k]) })),
        ...(a.left.gt(0) ? [{ kind: 'on_account', amount: toMoneyString(a.left) }] : []),
      ] : undefined;
      return {
        ledgerId: l.ledgerId, ...(l.fx ? { fx: { currency: led(l.ledgerId)?.currency, [l.fx.side]: l.fx.amount, rate: l.fx.rate, rateDate: l.fx.rateDate, rateSource: l.fx.rateSource } } : l.dr ? { dr: l.dr } : { cr: l.cr }), ...(refs ? { bills: refs } : {}),
        ...(l.costs.some((c) => c.centreId) ? { costs: l.costs.filter((c) => c.centreId).map((c) => ({ centreId: c.centreId, amount: c.amount })) } : {}),
        narration: l.narration || undefined, paymentMode: l.mode || undefined, instrumentNo: l.chequeNo.trim() || undefined, instrumentDate: l.chequeDate || undefined,
      };
    }),
  });
  const save = async (again: boolean) => {
    if (!ok || busy) return;
    setBusy(true); setErr(null);
    try {
      const v = was ? await call('PUT', `${base}/vouchers/${was.id}`, body(), { 'If-Match': String(was.version) }) : await post(`${base}/vouchers`, body(), key.current);
      key.current = crypto.randomUUID();
      if (again) { setLines([blank(), blank()]); setNarr(''); setDone(`${v.number} saved.`); setBills({}); setSaved((n) => n + 1); reloadMasters(); document.querySelector<HTMLElement>('form input[type=date]')?.focus(); } else onSaved(v);
    } catch (e) { setErr(e as ApiError); }
    setBusy(false);
  };
  const saveDraft = async () => {
    if (!ok || busy) return;
    setBusy(true); setErr(null);
    try {
      const d = draft ? await call('PUT', `${base}/voucher-drafts/${draft.id}`, body(), { 'If-Match': String(draft.version) })
        : await post(`${base}/voucher-drafts`, body(), key.current);
      key.current = crypto.randomUUID();
      go('/vouchers/drafts/' + d.id);
    } catch (e) { setErr(e as ApiError); }
    setBusy(false);
  };
  useEffect(() => { document.querySelector<HTMLElement>('form input[type=date]')?.focus(); }, []);
  const m = /^lines\[(\d+)\]/.exec(err?.field ?? '');
  return (
    <Page title={was ? `Edit ${was.number}` : draft ? `Edit ${NAMES[kind][0].toLowerCase()} draft` : `New ${NAMES[kind][0].toLowerCase()}`}
      actions={was ? <a className="btn" href={'#/vouchers/' + was.id}>Discard changes</a> : draft ? <a className="btn" href={'#/vouchers/drafts/' + draft.id}>Discard changes</a> : <div className="seg" role="group" aria-label="Voucher type">{Object.entries(NAMES).map(([k, [t, f]]) => <a key={k} href={'#/vouchers/new/' + k} aria-current={k === kind ? 'true' : undefined}>{t} <span className="kbd desk" style={{ marginLeft: 8 }}>{f}</span></a>)}</div>}>
      <form className="sched" onKeyDown={entryKeys(() => draft ? saveDraft() : save(false))} onSubmit={(e) => { e.preventDefault(); draft ? saveDraft() : save(false); }}>
        <div className="grid" style={{ padding: 18 }}>
          <Text label="Date" type="date" value={date} set={setDate} error={err?.field === 'date' ? err.message : undefined} />
          <Text label="Narration" value={narration} set={setNarr} maxLength={1000} placeholder="What is this for? (optional)" />
        </div>
        {err && err.field !== 'date' && <div style={{ padding: '0 18px 14px' }}><Msg kind="bad">{err.message}</Msg></div>}
        {done && !err && <div style={{ padding: '0 18px 14px' }}><Msg kind="good">{done}</Msg></div>}
        <div className="tw" style={{ borderRadius: 0 }}><table className="lines">
          <thead><tr><th style={{ width: '56%' }}>Ledger</th><th className="num">Debit</th><th className="num">Credit</th><th><span className="sr">Remove</span></th></tr></thead>
          <tbody>{lines.map((l, i) => {
            const L = led(l.ledgerId), open = bills[l.ledgerId] ?? [], bad = m && Number(m[1]) === i;
            const bank = !!L && groupOf(L)?.behavesAs === 'bank', a = L?.billwise ? allocate(l) : null, split = !!L?.costCentres && !!cc;
            return [
              <tr key={i}>
                <td className="wide" data-l="Ledger"><Combo label={`Ledger, line ${i + 1}`} value={l.ledgerId} options={kind === 'contra' ? cashBank : all} invalid={!!bad} onPick={(x) => pickLedger(i, x)} onCreate={can('masters.manage') ? (name) => setCreate({ i, name }) : undefined} />
                  {L && <span className="hint">{groupOf(L)?.name}</span>}</td>
                <td data-l="Debit"><input className="in num" inputMode="decimal" aria-label={`Debit, line ${i + 1}`} readOnly={!!l.fx} aria-invalid={dec(l.dr) === null} value={l.dr} onChange={(e) => set(i, { dr: e.target.value, cr: e.target.value ? '' : l.cr })} /></td>
                <td data-l="Credit"><input className="in num" inputMode="decimal" aria-label={`Credit, line ${i + 1}`} readOnly={!!l.fx} aria-invalid={dec(l.cr) === null} value={l.cr} onChange={(e) => set(i, { cr: e.target.value, dr: e.target.value ? '' : l.dr })} /></td>
                <td className="wide">{lines.length > 2 && <button type="button" className="btn plain icon" aria-label={`Remove line ${i + 1}`} onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}><Trash2 size={17} /></button>}</td>
              </tr>,
              (bank || L?.billwise || split || l.fx) && <tr key={i + 'more'} className="sub-line"><td className="wide" colSpan={4}>
                {l.fx && L?.currency && <><div className="alloc">
                  <select className="in" aria-label={`${L.currency} side, line ${i + 1}`} value={l.fx.side} onChange={(e) => setFx(i, { side: e.target.value as 'dr' | 'cr' })}><option value="dr">Debit in {L.currency}</option><option value="cr">Credit in {L.currency}</option></select>
                  <input className="in num" inputMode="decimal" aria-label={`${L.currency} amount, line ${i + 1}`} placeholder={`${L.currency} amount`} value={l.fx.amount} onChange={(e) => setFx(i, { amount: e.target.value })} />
                  <input className="in num" inputMode="decimal" aria-label={`Rupees for one ${L.currency}, line ${i + 1}`} placeholder={`₹ per ${L.currency}`} value={l.fx.rate} onChange={(e) => setFx(i, { rate: e.target.value })} /></div>
                  <span className="hint">{l.fx.rateSource && l.fx.rateDate ? `Rate from ${l.fx.rateSource}, ${nice(l.fx.rateDate)}. ` : ''}Any difference from the rate a bill was booked at goes to Exchange Gain or Loss when you save.</span></>}
                {bank && <div className="alloc"><select className="in" aria-label={`Payment mode, line ${i + 1}`} value={l.mode} onChange={(e) => set(i, { mode: e.target.value })}>{MODES.map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select><input className="in" aria-label={`Cheque or reference number, line ${i + 1}`} placeholder={l.mode === 'cheque' || l.mode === 'dd' ? 'Cheque number' : l.mode ? 'UTR or transaction id' : 'Cheque or reference number'} maxLength={50} value={l.chequeNo} onChange={(e) => set(i, { chequeNo: e.target.value })} />
                  <input className="in" type="date" aria-label={`Cheque or reference date, line ${i + 1}`} value={l.chequeDate} onChange={(e) => set(i, { chequeDate: e.target.value })} /></div>}
                {L?.billwise && <>
                  {l.bills.map((b, k) => <div className="alloc" key={k}>
                    <select className="in" aria-label={`Bill ${k + 1}, line ${i + 1}`} value={b.kind === 'agst_ref' ? 'a:' + b.billName : b.kind} onChange={(e) => pickBill(i, k, e.target.value)}>
                      {b.kind === 'agst_ref' && !open.some((x) => x.billName === b.billName) && <option value={'a:' + b.billName}>{b.billName || 'Choose a bill'}</option>}
                      {open.map((x) => <option key={x.billName} value={'a:' + x.billName}>Against {x.billName}, {amt(L.currency, pendingOf(x))} pending</option>)}
                      <option value="new_ref">New bill</option><option value="advance">Advance</option><option value="on_account">On account</option></select>
                    {b.kind !== 'agst_ref' && b.kind !== 'on_account' ? <input className="in" aria-label={`Bill number ${k + 1}, line ${i + 1}`} placeholder="Bill number" maxLength={100} value={b.billName} onChange={(e) => setBill(i, k, { billName: e.target.value })} /> : <span />}
                    <input className="in num" inputMode="decimal" aria-label={`Bill amount ${k + 1}, line ${i + 1}`} placeholder={a && !b.amount && a.spare.gt(0) ? toMoneyString(a.spare) : 'Amount'} value={b.amount} onChange={(e) => setBill(i, k, { amount: e.target.value })} />
                    <button type="button" className="btn plain icon" aria-label={`Remove bill ${k + 1} from line ${i + 1}`} onClick={() => set(i, { bills: l.bills.filter((_, j) => j !== k) })}><Trash2 size={16} /></button>
                  </div>)}
                  <div className="row" style={{ gap: 12 }}>
                    <button type="button" className="btn plain" onClick={() => set(i, { bills: [...l.bills, open.some((x) => !l.bills.some((b) => b.billName === x.billName)) ? { kind: 'agst_ref', billName: '', amount: '' } : { kind: 'new_ref', billName: '', amount: '' }] })}><Plus size={16} aria-hidden /> {l.bills.length ? 'Another bill' : 'Set against bills'}</button>
                    <span className="hint" role="status">{!a ? '' : a.left.isNegative() ? `Bills exceed the line by ${amt(L?.currency, toMoneyString(a.left.abs()))}` : !l.bills.length ? 'All on account' : a.left.gt(0) && a.complete ? `${amt(L?.currency, toMoneyString(a.left))} stays on account` : !a.complete ? 'Give each bill an amount' : 'Fully set against bills'}</span>
                  </div>
                </>}
                {split && <CostSplit l={l} i={i} cc={cc!} set={(costs) => set(i, { costs })} />}
              </td></tr>,
            ];
          })}</tbody>
        </table></div>
        <div className="bar">
          <div className="row"><button type="button" className="btn" onClick={() => setLines((ls) => [...ls, blank()])}><Plus size={17} aria-hidden /> Add line</button>
            <span className={`bal ${diff?.isZero() && dr?.gt(0) ? 'y' : 'n'}`} role="status">{diff === null ? 'Check the amounts' : diff.isZero() ? (dr!.gt(0) ? <><Check size={17} aria-hidden /> Balanced at {inr(toMoneyString(dr!))}</> : 'Enter amounts') : `${diff.gt(0) ? 'Credit' : 'Debit'} ${formatINR(diff.abs())} more to balance`}</span></div>
          <div className="row">{!was && !draft && <button type="button" className="btn" disabled={!ok || busy} onClick={() => save(true)}>Save and new</button>}{!was && <button type="button" className="btn" disabled={!ok || busy} onClick={saveDraft}>{draft ? 'Save draft changes' : 'Save for approval'}</button>}{!draft && <button className="btn pri" data-next disabled={!ok || busy}>{was ? 'Save changes' : 'Save voucher'} <span className="kbd desk">Ctrl S</span></button>}</div>
        </div>
      </form>
      {create && <NewLedger name={create.name} onClose={() => setCreate(null)} onDone={(l) => { reloadMasters(); set(create.i, { ledgerId: l.id }); setCreate(null); }} />}
    </Page>
  );
}

/** Shares of one line by cost centre; in each category used they add up to the line. */
function CostSplit({ l, i, cc, set }: { l: Line; i: number; cc: CostCentres; set: (c: Cost[]) => void }) {
  const groups = centreOptions(cc), check = costCheck(l, cc);
  const put = (k: number, p: Partial<Cost>) => set(l.costs.map((c, j) => (j === k ? { ...c, ...p } : c)));
  if (!groups.length) return <p className="hint">This ledger splits by cost centre. <a href="#/cost-centres">Add cost centres</a> first.</p>;
  return <>
    {l.costs.map((c, k) => <div className="alloc" key={k}>
      <select className="in" aria-label={`Cost centre ${k + 1}, line ${i + 1}`} value={c.centreId} onChange={(e) => put(k, { centreId: e.target.value })}>
        <option value="">Choose a cost centre</option>
        {groups.map((g) => <optgroup key={g.category.id} label={g.category.name}>{g.centres.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</optgroup>)}
      </select>
      <span />
      <input className="in num" inputMode="decimal" aria-label={`Cost centre amount ${k + 1}, line ${i + 1}`} placeholder={l.dr || l.cr || 'Amount'} value={c.amount} onChange={(e) => put(k, { amount: e.target.value })} />
      <button type="button" className="btn plain icon" aria-label={`Remove cost centre ${k + 1} from line ${i + 1}`} onClick={() => set(l.costs.filter((_, j) => j !== k))}><Trash2 size={16} /></button>
    </div>)}
    <div className="row" style={{ gap: 12 }}>
      <button type="button" className="btn plain" onClick={() => set([...l.costs, { centreId: '', amount: l.costs.length ? '' : (l.dr || l.cr) }])}><Plus size={16} aria-hidden /> {l.costs.length ? 'Another cost centre' : 'Split by cost centre'}</button>
      <span className="hint" role="status">{check.text}</span>
    </div>
  </>;
}

function Show({ v, typeName, canEdit, canCancel, canReverse, onGone }: { v: any; typeName: string; canEdit: boolean; canCancel: boolean; canReverse: boolean; onGone: () => void }) {
  const { base, company, can } = useApp();
  // A reversed voucher stays as posted; under reverse-only, nothing posted is altered or cancelled.
  const [repeat, setRepeat] = useState(false);
  // Posted foreign amounts and rates never change, and next month's rate will be another one.
  const foreign = v.lines.some((l: any) => l.fx);
  const live = v.status === 'active' && !v.reversedBy, fixable = live && company.voucherCorrection !== 'reverse_only';
  return (
    <Page title={`${typeName} ${v.number}`} lead={<>{nice(v.date)}{v.status === 'cancelled' && <span className="stamp">VOID</span>}{v.reversedBy && <span className="stamp">REVERSED</span>}</>}
      actions={<><button className="btn" onClick={() => print()}>Print</button>{canEdit && fixable && !foreign && <a className="btn" href={`#/vouchers/${v.id}/edit`}>Edit</a>}{canReverse && live && !v.reversalOf && <ReverseButton v={v} />}{can('voucher.create') && v.status === 'active' && !v.reversalOf && !foreign && <button className="btn" onClick={() => setRepeat(true)}>Repeat…</button>}{canCancel && fixable && <CancelButton path={`${base}/vouchers/${v.id}/cancel`} what={v.number} onDone={onGone} />}</>}>
      {v.reversedBy && <Msg kind="good">Reversed by <a href={'#/vouchers/' + v.reversedBy.id}>{v.reversedBy.number}</a>. Both stay in the books and net to zero.</Msg>}
      {v.reversalOf && <Msg kind="good">This reverses <a href={'#/vouchers/' + v.reversalOf.id}>{v.reversalOf.number}</a>.</Msg>}
      <div className="tw"><table><thead><tr><th>Ledger</th><th>Bill</th><th className="num">Debit</th><th className="num">Credit</th></tr></thead>
        <tbody>{v.lines.map((l: any, i: number) => <tr key={i}><td><a href={'#/ledgers/' + l.ledgerId}>{l.ledgerName}</a>{l.fx && <div className="muted">{l.fx.currency} {l.fx.dr || l.fx.cr} at ₹{l.fx.rate.replace(/\.?0+$/, '')}, {l.fx.rateSource}, {nice(l.fx.rateDate)}</div>}</td><td>{l.bills.map((b: any) => (l.bills.length > 1 ? `${b.billName} ${inr(b.amount)}` : b.billName)).join(', ')}{l.costs?.length > 0 && <div className="muted">{l.costs.map((c: any) => `${c.centreName} ${inr(c.amount)}`).join(' · ')}</div>}{(l.instrumentNo || l.paymentMode) && <div className="muted">{l.paymentMode ? modeName(l.paymentMode) + ' ' : 'Ref '}{l.instrumentNo}{l.instrumentDate ? `, ${nice(l.instrumentDate)}` : ''}</div>}</td><td className="num">{fig(l.dr)}</td><td className="num">{fig(l.cr)}</td></tr>)}</tbody>
        <tfoot><tr><td colSpan={2}>Total</td><td className="num"><span>{fig(v.totals.dr)}</span></td><td className="num"><span>{fig(v.totals.cr)}</span></td></tr></tfoot></table></div>
      {v.narration && <p className="lead">{v.narration}</p>}
      {repeat && <RepeatDialog v={v} onClose={() => setRepeat(false)} />}
      <Attachments entity="voucher" id={v.id} canAdd={can('voucher.create') || can('voucher.alter_any')} />
    </Page>
  );
}

/** Posts a mirror voucher on the chosen date; the original is left as it is. */
function ReverseButton({ v }: { v: any }) {
  const { base, go, company } = useApp();
  const [open, setOpen] = useState(false), [date, setDate] = useState(() => (today() < v.date ? v.date : today())), [err, setErr] = useState('');
  const key = useRef(crypto.randomUUID());
  const lockedNote = company.lockedUntil && v.date <= company.lockedUntil ? ' Its period is locked, so date the reversal after ' + nice(company.lockedUntil) + '.' : '';
  const run = async () => {
    try { const r = await post<any>(`${base}/vouchers/${v.id}/reverse`, { date }, key.current); go('/vouchers/' + r.id); }
    catch (e) { setErr((e as Error).message); key.current = crypto.randomUUID(); }
  };
  if (!open) return <button className="btn" onClick={() => { setErr(''); setOpen(true); }}>Reverse</button>;
  return <>{err && <Msg kind="bad">{err}</Msg>}<Text label={`Reverse ${v.number} on`} type="date" value={date} set={setDate} hint={`Posts the same entries with Debit and Credit swapped.${lockedNote}`} />
    <button className="btn" onClick={() => setOpen(false)}>Keep it</button><button className="btn pri" disabled={!date} onClick={run}>Post reversal</button></>;
}

/** Two presses, in place, instead of a browser prompt. */
export function CancelButton({ path, what, onDone }: { path: string; what: string; onDone: () => void }) {
  const [sure, setSure] = useState(false), [err, setErr] = useState('');
  const run = async () => { try { await call('POST', path, {}); setSure(false); onDone(); } catch (e) { setErr((e as Error).message); setSure(false); } };
  return <>{err && <Msg kind="bad">{err}</Msg>}{sure ? <><button className="btn" onClick={() => setSure(false)}>Keep it</button><button className="btn warn" autoFocus onClick={run}>Yes, cancel {what}</button></> : <button className="btn warn" onClick={() => { setErr(''); setSure(true); }}>Cancel {what}</button>}</>;
}
export const useDebounced = <T,>(v: T, ms: number): T => {
  const [x, set] = useState(v);
  const s = useMemo(() => JSON.stringify(v), [v]);
  useEffect(() => { const t = setTimeout(() => set(v), ms); return () => clearTimeout(t); }, [s]); // eslint-disable-line
  return x;
};
