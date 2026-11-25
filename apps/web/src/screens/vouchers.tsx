import { formatINR, parseMoney, toMoneyString } from '@bahi/shared';
import { Check, Plus, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ApiError, call, get, nice, post, today, useGet } from '../api';
import { Combo, Empty, entryKeys, fig, inr, Load, Msg, Page, Text, useApp, useLedgerOpts } from '../ui';
import { VoucherTable } from './home';
import { NewLedger } from './masters';

const NAMES: Record<string, [string, string]> = { payment: ['Payment', 'F5'], receipt: ['Receipt', 'F6'], contra: ['Contra', 'F4'], journal: ['Journal', 'F7'] };

export function VoucherList() {
  const { base, can, types } = useApp();
  const [type, setType] = useState('');
  const q = useGet<any>(`${base}/vouchers?limit=200&sort=-date${type ? '&typeId=' + type : ''}`);
  return (
    <Page title="Vouchers" actions={can('voucher.create') && <a className="btn pri desk" href="#/vouchers/new/payment"><Plus size={18} aria-hidden /> New voucher</a>}>
      <div className="seg" role="group" aria-label="Voucher type" style={{ justifySelf: 'start' }}>
        <button aria-pressed={!type} onClick={() => setType('')}>All</button>{types.map((t) => <button key={t.id} aria-pressed={type === t.id} onClick={() => setType(t.id)}>{t.name}</button>)}
      </div>
      <div className="sched"><Load q={q}>{(x) => { const v = x.data ?? x; return v.length ? <VoucherTable rows={v} /> : <Empty text="No vouchers here yet." />; }}</Load></div>
    </Page>
  );
}

interface Line { ledgerId: string; dr: string; cr: string; bill: string; billNew: string }
const blank = (): Line => ({ ledgerId: '', dr: '', cr: '', bill: '', billNew: '' });
const dec = (s: string) => { try { return parseMoney(s || '0'); } catch { return null; } };

export function VoucherEntry({ base: kind, id }: { base: string; id?: string }) {
  const { base, types, go, reloadMasters, can } = useApp();
  const old = useGet<any>(id ? `${base}/vouchers/${id}` : null);
  const type = id ? types.find((t) => t.id === old.data?.voucherTypeId) : types.find((t) => t.baseType === kind);
  useEffect(() => {
    if (type && ['sales', 'purchase', 'credit_note', 'debit_note'].includes(type.baseType)) go(`/${type.baseType === 'sales' || type.baseType === 'credit_note' ? 'sales' : 'purchases'}/${id}`);
  }, [type, id, go]);
  if (id) return <Load q={old}>{(v) => <Show v={v} typeName={type?.name ?? 'Voucher'} reload={old.reload} canCancel={can('voucher.cancel')} onGone={() => { reloadMasters(); old.reload(); }} />}</Load>;
  if (!type || !NAMES[kind]) return <Msg kind="bad">Choose a voucher type.</Msg>;
  return <Entry key={kind} kind={kind} typeId={type.id} onSaved={(v) => { reloadMasters(); go('/vouchers/' + v.id); }} />;
}

function Entry({ kind, typeId, onSaved }: { kind: string; typeId: string; onSaved: (v: any) => void }) {
  const { base, ledgers, groupOf, can, reloadMasters } = useApp();
  const [date, setDate] = useState(today()), [narration, setNarr] = useState('');
  const [lines, setLines] = useState<Line[]>([blank(), blank()]);
  const [err, setErr] = useState<ApiError | null>(null), [busy, setBusy] = useState(false), [done, setDone] = useState('');
  const [bills, setBills] = useState<Record<string, any[]>>({}), [create, setCreate] = useState<{ i: number; name: string } | null>(null);
  const key = useRef(crypto.randomUUID());
  const all = useLedgerOpts();
  const cashBank = useLedgerOpts(useCallback((_l: any, g: any) => g?.behavesAs === 'bank' || g?.behavesAs === 'cash', []));
  const set = (i: number, p: Partial<Line>) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...p } : l)));
  const led = (x: string) => ledgers.find((l) => l.id === x);
  const side = (f: 'dr' | 'cr') => lines.reduce<ReturnType<typeof parseMoney> | null>((a, l) => { const d = dec(l[f]); return a && d ? a.plus(d) : null; }, parseMoney('0'));
  const dr = side('dr'), cr = side('cr');
  const diff = dr && cr ? dr.minus(cr) : null;
  const ok = !!diff && diff.isZero() && !!dr && dr.gt(0) && lines.filter((l) => l.ledgerId && (l.dr || l.cr)).length >= 2;

  const pickLedger = (i: number, ledgerId: string) => {
    // The first free amount box is filled with what is still needed to balance.
    const need = diff && !lines[i].dr && !lines[i].cr && !diff.isZero() ? (diff.gt(0) ? { cr: toMoneyString(diff) } : { dr: toMoneyString(diff.neg()) }) : {};
    set(i, { ledgerId, bill: '', billNew: '', ...need });
    if (led(ledgerId)?.billwise && !bills[ledgerId]) get<any[]>(`${base}/ledgers/${ledgerId}/open-bills?asOf=${date}`).then((b) => setBills((x) => ({ ...x, [ledgerId]: b })), () => undefined);
    if (i === lines.length - 1) setLines((ls) => [...ls, blank()]);
  };
  const save = async (again: boolean) => {
    if (!ok || busy) return;
    setBusy(true); setErr(null);
    try {
      const v = await post(`${base}/vouchers`, {
        voucherTypeId: typeId, date, narration: narration || undefined,
        lines: lines.filter((l) => l.ledgerId && (l.dr || l.cr)).map((l) => {
          const amount = l.dr || l.cr;
          const bs = !l.bill ? undefined : l.bill === 'new' ? [{ kind: 'new_ref', billName: l.billNew, amount }] : l.bill === 'advance' ? [{ kind: 'advance', billName: l.billNew, amount }] : [{ kind: 'agst_ref', billName: l.bill, amount }];
          return { ledgerId: l.ledgerId, ...(l.dr ? { dr: l.dr } : { cr: l.cr }), ...(bs ? { bills: bs } : {}) };
        }),
      }, key.current);
      key.current = crypto.randomUUID();
      if (again) { setLines([blank(), blank()]); setNarr(''); setDone(`${v.number} saved.`); setBills({}); reloadMasters(); document.querySelector<HTMLElement>('form input[type=date]')?.focus(); } else onSaved(v);
    } catch (e) { setErr(e as ApiError); }
    setBusy(false);
  };
  useEffect(() => { document.querySelector<HTMLElement>('form input[type=date]')?.focus(); }, []);
  const m = /^lines\[(\d+)\]/.exec(err?.field ?? '');
  return (
    <Page title={`New ${NAMES[kind][0].toLowerCase()}`} actions={<div className="seg" role="group" aria-label="Voucher type">{Object.entries(NAMES).map(([k, [t, f]]) => <a key={k} href={'#/vouchers/new/' + k} aria-current={k === kind ? 'true' : undefined}>{t} <span className="kbd desk" style={{ marginLeft: 8 }}>{f}</span></a>)}</div>}>
      <form className="sched" onKeyDown={entryKeys(() => save(false))} onSubmit={(e) => { e.preventDefault(); save(false); }}>
        <div className="grid" style={{ padding: 18 }}>
          <Text label="Date" type="date" value={date} set={setDate} error={err?.field === 'date' ? err.message : undefined} />
          <Text label="Narration" value={narration} set={setNarr} maxLength={1000} placeholder="What is this for? (optional)" />
        </div>
        {err && err.field !== 'date' && <div style={{ padding: '0 18px 14px' }}><Msg kind="bad">{err.message}</Msg></div>}
        {done && !err && <div style={{ padding: '0 18px 14px' }}><Msg kind="good">{done}</Msg></div>}
        <div className="tw" style={{ borderRadius: 0 }}><table className="lines">
          <thead><tr><th style={{ width: '40%' }}>Ledger</th><th style={{ width: '22%' }}>Bill</th><th className="num">Debit</th><th className="num">Credit</th><th><span className="sr">Remove</span></th></tr></thead>
          <tbody>{lines.map((l, i) => {
            const L = led(l.ledgerId), open = bills[l.ledgerId] ?? [], bad = m && Number(m[1]) === i;
            return (
              <tr key={i}>
                <td className="wide" data-l="Ledger"><Combo label={`Ledger, line ${i + 1}`} value={l.ledgerId} options={kind === 'contra' ? cashBank : all} invalid={!!bad} onPick={(x) => pickLedger(i, x)} onCreate={can('masters.manage') ? (name) => setCreate({ i, name }) : undefined} />
                  {L && <span className="hint">{groupOf(L)?.name}</span>}</td>
                <td className="wide" data-l={L?.billwise ? 'Bill' : undefined}>{L?.billwise && <>
                  <select className="in" aria-label={`Bill, line ${i + 1}`} value={l.bill} onChange={(e) => { const b = open.find((x) => x.billName === e.target.value); set(i, { bill: e.target.value, ...(b && !l.dr && !l.cr ? (Number(b.pending.dr) ? { cr: b.pending.dr } : { dr: b.pending.cr }) : {}) }); }}>
                    <option value="">On account</option>{open.map((b) => <option key={b.billName} value={b.billName}>{b.billName}, {Number(b.pending.dr) ? inr(b.pending.dr) : inr(b.pending.cr)} pending</option>)}<option value="new">New bill…</option><option value="advance">Advance…</option></select>
                  {(l.bill === 'new' || l.bill === 'advance') && <input className="in" style={{ marginTop: 6 }} aria-label="Bill name" placeholder="Bill number" value={l.billNew} onChange={(e) => set(i, { billNew: e.target.value })} />}</>}</td>
                <td data-l="Debit"><input className="in num" inputMode="decimal" aria-label={`Debit, line ${i + 1}`} aria-invalid={dec(l.dr) === null} value={l.dr} onChange={(e) => set(i, { dr: e.target.value, cr: e.target.value ? '' : l.cr })} /></td>
                <td data-l="Credit"><input className="in num" inputMode="decimal" aria-label={`Credit, line ${i + 1}`} aria-invalid={dec(l.cr) === null} value={l.cr} onChange={(e) => set(i, { cr: e.target.value, dr: e.target.value ? '' : l.dr })} /></td>
                <td className="wide">{lines.length > 2 && <button type="button" className="btn plain icon" aria-label={`Remove line ${i + 1}`} onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}><Trash2 size={17} /></button>}</td>
              </tr>);
          })}</tbody>
        </table></div>
        <div className="bar">
          <div className="row"><button type="button" className="btn" onClick={() => setLines((ls) => [...ls, blank()])}><Plus size={17} aria-hidden /> Add line</button>
            <span className={`bal ${diff?.isZero() && dr?.gt(0) ? 'y' : 'n'}`} role="status">{diff === null ? 'Check the amounts' : diff.isZero() ? (dr!.gt(0) ? <><Check size={17} aria-hidden /> Balanced at {inr(toMoneyString(dr!))}</> : 'Enter amounts') : `${diff.gt(0) ? 'Credit' : 'Debit'} ${formatINR(diff.abs())} more to balance`}</span></div>
          <div className="row"><button type="button" className="btn" disabled={!ok || busy} onClick={() => save(true)}>Save and new</button><button className="btn pri" data-next disabled={!ok || busy}>Save voucher <span className="kbd desk">Ctrl S</span></button></div>
        </div>
      </form>
      {create && <NewLedger name={create.name} onClose={() => setCreate(null)} onDone={(l) => { reloadMasters(); set(create.i, { ledgerId: l.id }); setCreate(null); }} />}
    </Page>
  );
}

function Show({ v, typeName, canCancel, onGone }: { v: any; typeName: string; reload: () => void; canCancel: boolean; onGone: () => void }) {
  const { base } = useApp();
  return (
    <Page title={`${typeName} ${v.number}`} lead={<>{nice(v.date)}{v.status === 'cancelled' && <span className="stamp">VOID</span>}</>}
      actions={<><button className="btn" onClick={() => print()}>Print</button>{canCancel && v.status === 'active' && <CancelButton path={`${base}/vouchers/${v.id}/cancel`} what={v.number} onDone={onGone} />}</>}>
      <div className="tw"><table><thead><tr><th>Ledger</th><th>Bill</th><th className="num">Debit</th><th className="num">Credit</th></tr></thead>
        <tbody>{v.lines.map((l: any, i: number) => <tr key={i}><td><a href={'#/ledgers/' + l.ledgerId}>{l.ledgerName}</a></td><td>{l.bills.map((b: any) => b.billName).join(', ')}</td><td className="num">{fig(l.dr)}</td><td className="num">{fig(l.cr)}</td></tr>)}</tbody>
        <tfoot><tr><td colSpan={2}>Total</td><td className="num"><span>{fig(v.totals.dr)}</span></td><td className="num"><span>{fig(v.totals.cr)}</span></td></tr></tfoot></table></div>
      {v.narration && <p className="lead">{v.narration}</p>}
    </Page>
  );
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
