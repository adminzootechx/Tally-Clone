import { ColumnMap, findHeader, guessColumns, parseCsv, parseMoney, readStatement, toMoneyString } from '@bahi/shared';
import { Check, Upload } from 'lucide-react';
import { useCallback, useMemo, useRef, useState } from 'react';
import { ApiError, call, nice, post, today, useGet } from '../api';
import { Combo, Dialog, Empty, fig, inr, Load, Msg, Page, Text, Tick, useApp, useLedgerOpts } from '../ui';
import { FileStatement, StatementMail } from './statement-mail';

const signed = (v: string) => (v.startsWith('-') ? `−${inr(v.slice(1))}` : inr(v));

export function Banking({ id }: { id?: string }) {
  const { ledgers, groupOf } = useApp();
  const banks = ledgers.filter((l) => l.active && groupOf(l)?.behavesAs === 'bank');
  if (!banks.length) return <Page title="Bank reconciliation"><div className="sched"><Empty text="Add your bank account as a ledger under Bank Accounts first."><a className="btn pri" href="#/ledgers">Open ledgers</a></Empty></div></Page>;
  const bank = banks.find((b) => b.id === id) ?? banks[0];
  return <Reconcile key={bank.id} bank={bank} banks={banks} />;
}

function Reconcile({ bank, banks }: { bank: { id: string; name: string }; banks: { id: string; name: string }[] }) {
  const { base, can, reloadMasters } = useApp();
  const [asOf, setAsOf] = useState(today());
  const q = useGet<any>(asOf ? `${base}/bank/${bank.id}?asOf=${asOf}` : null);
  const [line, setLine] = useState<string | null>(null), [picked, setPicked] = useState<string[]>([]);
  const [msg, setMsg] = useState<{ k: 'good' | 'bad'; t: string } | null>(null), [busy, setBusy] = useState(false), [imp, setImp] = useState(false);
  const [other, setOther] = useState(''), [clearOn, setClearOn] = useState(today());
  const key = useRef(crypto.randomUUID());
  const edit = can('voucher.alter_any');
  const opts = useLedgerOpts(useCallback((l: any) => l.id !== bank.id, [bank.id]));
  const act = async (f: () => Promise<any>, ok: (r: any) => string) => {
    setBusy(true); setMsg(null);
    try { const r = await f(); setMsg({ k: 'good', t: ok(r) }); setLine(null); setPicked([]); setOther(''); key.current = crypto.randomUUID(); q.reload(); reloadMasters(); } catch (e) { setMsg({ k: 'bad', t: (e as ApiError).message }); }
    setBusy(false);
  };
  const B = `${base}/bank/${bank.id}`;
  return (
    <Page title="Bank reconciliation" lead={`${bank.name}. Statement lines on the left, book entries on the right. Match them until the difference is nil.`}
      actions={<>{banks.length > 1 && <div className="seg">{banks.map((b) => <a key={b.id} href={'#/banking/' + b.id} aria-current={b.id === bank.id ? 'true' : undefined}>{b.name}</a>)}</div>}
        {edit && <button className="btn pri" onClick={() => setImp(true)}><Upload size={17} aria-hidden /> Import statement</button>}</>}>
      {msg && <Msg kind={msg.k}>{msg.t}</Msg>}
      <Load q={q}>{(x) => {
        const r = x.brs, L = x.lines.find((l: any) => l.id === line), sel = x.entries.filter((e: any) => picked.includes(e.id));
        const sum = sel.reduce((a: any, e: any) => a.plus(parseMoney(e.amount)), parseMoney('0'));
        const diff = L ? parseMoney(L.amount).minus(sum) : null;
        const agrees = r.difference === '0.00' && r.effect.missing === '0.00' && !r.items.some((i: any) => i.kind === 'missing');
        return <>
          <div className="halves">
            <section className="sched" aria-labelledby="brs"><div className="sched-h"><h2 id="brs">Reconciliation on {nice(r.asOf)}</h2><input className="in" style={{ width: 170 }} type="date" aria-label="Reconcile as at" value={asOf} onChange={(e) => setAsOf(e.target.value)} /></div>
              <div className="ln"><span>Balance in the books</span><span>{signed(r.books)}</span></div>
              <div className="ln"><span>Entered in the books, not yet through the bank</span><span>{signed(r.effect.uncleared)}</span></div>
              {r.effect.early !== '0.00' && <div className="ln"><span>Through the bank, entered in the books later</span><span>{signed(r.effect.early)}</span></div>}
              <div className={`ln ${r.effect.missing !== '0.00' ? 'due' : ''}`}><span>On the statement, not in the books</span><span>{signed(r.effect.missing)}</span></div>
              <div className="tot"><span>The bank should show</span><span>{signed(r.bank)}</span></div>
              <div className="ln"><span>{r.statement ? `Statement balance, ${nice(r.statementDate)}` : 'No statement imported up to this date'}</span><span>{r.statement ? signed(r.statement) : ''}</span></div>
              {r.difference !== null && <div className={`ln ${r.difference === '0.00' ? '' : 'owed'}`}><span>Difference</span><span>{signed(r.difference)}{r.difference === '0.00' && <Tick label="Agrees" />}</span></div>}
              {edit && agrees && x.ledger.reconciledUpto !== r.asOf && <div className="bar"><span className="muted">{x.ledger.reconciledUpto ? `Marked reconciled up to ${nice(x.ledger.reconciledUpto)}.` : ''}</span><button className="btn" disabled={busy} onClick={() => act(() => post(`${B}/reconciled`, { date: r.asOf }), () => `Marked reconciled up to ${nice(r.asOf)}.`)}>Mark reconciled up to {nice(r.asOf)}</button></div>}
            </section>
            <section className="sched" aria-labelledby="sug"><div className="sched-h"><h2 id="sug">Suggested matches</h2>{edit && x.suggestions.length > 0 && <button className="btn pri" disabled={busy} onClick={() => act(() => post(`${B}/match`, { matches: x.suggestions.map((s: any) => ({ lineId: s.lineId, entryIds: [s.entryId] })) }), (m) => `${m.matched} matched.`)}>Accept all {x.suggestions.length}</button>}</div>
              {x.suggestions.length ? <div className="tw"><table><tbody>{x.suggestions.map((s: any) => {
                const l = x.lines.find((y: any) => y.id === s.lineId), e = x.entries.find((y: any) => y.id === s.entryId);
                return <tr key={s.lineId}><td>{nice(l.date)} {l.description}<div className="muted">{e.label}, {nice(e.date)}{s.byRef ? ', same cheque or reference' : ''}</div></td><td className="num">{signed(l.amount)}</td></tr>;
              })}</tbody></table></div> : <Empty text={x.lines.length ? 'Nothing more matches by amount and date. Match the rest by hand below.' : 'Import a statement and matching lines show up here.'} />}
            </section>
          </div>
          <div className="halves">
            <section className="sched" aria-labelledby="st"><div className="sched-h"><h2 id="st">On the statement, not matched</h2><span>{x.lines.length}</span></div>
              {x.lines.length ? <div className="tw"><table><thead><tr><th><span className="sr">Choose</span></th><th>Date</th><th>Description</th><th className="num">Amount</th></tr></thead>
                <tbody>{x.lines.map((l: any) => <tr key={l.id} className="go" onClick={() => setLine(line === l.id ? null : l.id)}>
                  <td><input type="radio" name="line" aria-label={`Choose ${l.description ?? 'line'} ${l.amount}`} checked={line === l.id} onClick={(ev) => ev.stopPropagation()} onChange={() => setLine(l.id)} disabled={!edit} /></td>
                  <td style={{ whiteSpace: 'nowrap' }}>{nice(l.date)}</td><td>{l.description}{l.ref && <div className="muted">{l.ref}</div>}</td><td className="num">{signed(l.amount)}</td></tr>)}</tbody></table></div> : <Empty text="Every statement line is matched." />}
            </section>
            <section className="sched" aria-labelledby="bk"><div className="sched-h"><h2 id="bk">In the books, not through the bank</h2><span>{x.entries.length}</span></div>
              {x.entries.length ? <div className="tw"><table><thead><tr><th><span className="sr">Choose</span></th><th>Date</th><th>Voucher</th><th className="num">Amount</th></tr></thead>
                <tbody>{x.entries.map((e: any) => <tr key={e.id} className="go" onClick={() => edit && setPicked(picked.includes(e.id) ? picked.filter((p) => p !== e.id) : [...picked, e.id])}>
                  <td><input type="checkbox" aria-label={`Choose ${e.label}`} checked={picked.includes(e.id)} disabled={!edit} onClick={(ev) => ev.stopPropagation()} onChange={(ev) => { const checked = ev.target.checked; setPicked((prev) => checked ? [...prev, e.id] : prev.filter((p) => p !== e.id)); }} /></td>
                  <td style={{ whiteSpace: 'nowrap' }}>{nice(e.date)}</td><td><a href={'#/vouchers/' + e.voucherId} onClick={(ev) => ev.stopPropagation()}>{e.label}</a><div className="muted">{e.text}{e.ref ? `, ${e.ref}` : ''}</div></td><td className="num">{signed(e.amount)}</td></tr>)}</tbody></table></div> : <Empty text="Every book entry has gone through the bank." />}
            </section>
          </div>
          {edit && (L || sel.length > 0) && (
            <div className="panel" role="region" aria-label="Chosen" style={{ position: 'sticky', bottom: 12, boxShadow: '0 8px 24px rgba(28,39,51,.14)' }}>
              {L && sel.length > 0 && <div className="row" style={{ justifyContent: 'space-between' }}>
                <span>Statement {signed(L.amount)}, chosen entries {signed(toMoneyString(sum))}{diff!.isZero() ? '' : `, ${signed(toMoneyString(diff!))} still to find`}</span>
                <div className="row"><button className="btn" onClick={() => { setLine(null); setPicked([]); }}>Clear</button><button className="btn pri" disabled={busy || !diff!.isZero()} onClick={() => act(() => post(`${B}/match`, { matches: [{ lineId: L.id, entryIds: picked }] }), () => 'Matched.')}><Check size={17} aria-hidden /> Match</button></div></div>}
              {L && !sel.length && <div className="row" style={{ alignItems: 'end' }}>
                <div className="field" style={{ flex: '1 1 260px' }}><label htmlFor="other">Not in the books? Enter it against</label><Combo id="other" value={other} options={opts} onPick={setOther} placeholder="Bank charges, a customer, a supplier…" /></div>
                <button className="btn pri" disabled={busy || !other} onClick={() => act(() => post(`${base}/bank/lines/${L.id}/voucher`, { ledgerId: other }, key.current), (v) => `${v.number} entered and matched.`)}>Enter as {parseMoney(L.amount).gt(0) ? 'receipt' : 'payment'}</button>
                <button className="btn warn" disabled={busy} onClick={() => act(() => call('DELETE', `${base}/bank/lines/${L.id}`), () => 'Line removed.')}>Remove line</button></div>}
              {!L && sel.length > 0 && <div className="row" style={{ alignItems: 'end' }}>
                <span style={{ flex: '1 1 220px' }}>{sel.length} chosen, {signed(toMoneyString(sum))}. Choose a statement line to match, or clear them by hand.</span>
                <div style={{ width: 190 }}><Text label="Bank date" type="date" value={clearOn} set={setClearOn} /></div>
                <button className="btn" disabled={busy || !clearOn} onClick={() => act(() => post(`${B}/clear`, { entryIds: picked, bankDate: clearOn }), (r) => `${r.cleared} cleared on ${nice(clearOn)}.`)}>Clear on this date</button></div>}
            </div>)}
          <div className="halves">
            <section className="sched" aria-labelledby="mt"><div className="sched-h"><h2 id="mt">Matched</h2><span>Latest 40</span></div>
              {x.matched.length ? <div className="tw"><table><tbody>{x.matched.map((m: any) => <tr key={m.id}><td style={{ whiteSpace: 'nowrap' }}>{nice(m.date)}</td><td>{m.description}<div className="muted">{m.vouchers}</div></td><td className="num">{signed(m.amount)}</td>
                <td>{edit && <button className="btn plain" disabled={busy} onClick={() => act(() => post(`${base}/bank/lines/${m.id}/unmatch`, {}), () => 'Match undone.')}>Undo</button>}</td></tr>)}</tbody></table></div> : <Empty text="Nothing matched yet." />}
            </section>
            <section className="sched" aria-labelledby="bh"><div className="sched-h"><h2 id="bh">Cleared by hand</h2><span>No statement line</span></div>
              {x.byHand.length ? <div className="tw"><table><tbody>{x.byHand.map((e: any) => <tr key={e.id}><td style={{ whiteSpace: 'nowrap' }}>{nice(e.bankDate)}</td><td>{e.label}<div className="muted">{e.text}</div></td><td className="num">{signed(e.amount)}</td>
                <td>{edit && <button className="btn plain" disabled={busy} onClick={() => act(() => post(`${B}/clear`, { entryIds: [e.id], bankDate: null }), () => 'Bank date removed.')}>Undo</button>}</td></tr>)}</tbody></table></div> : <Empty text="None." />}
            </section>
          </div>
        </>;
      }}</Load>
      {edit && !(bank as any).currency && <StatementMail key={bank.id} bank={bank} onImported={q.reload} />}
      {imp && <Import bank={bank} onClose={() => setImp(false)} onDone={(r) => { setImp(false); setMsg({ k: 'good', t: `${r.added} line${r.added === 1 ? '' : 's'} imported${r.skipped ? `, ${r.skipped} already there` : ''}.` }); q.reload(); }} />}
    </Page>
  );
}

const FIELDS: [keyof ColumnMap, string][] = [['date', 'Date'], ['description', 'Description'], ['ref', 'Cheque or reference'], ['debit', 'Withdrawal'], ['credit', 'Deposit'], ['amount', 'Single amount column'], ['sign', 'Dr / Cr column'], ['balance', 'Balance']];

function Import({ bank, onClose, onDone }: { bank: { id: string; name: string }; onClose: () => void; onDone: (r: { added: number; skipped: number }) => void }) {
  const { base } = useApp();
  const [rows, setRows] = useState<string[][] | null>(null), [head, setHead] = useState(0), [map, setMap] = useState<ColumnMap | null>(null);
  const [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const res = useMemo(() => (rows && map ? readStatement(rows, head, map) : null), [rows, head, map]);
  const file = async (f?: File) => {
    if (!f) return;
    setErr('');
    const r = parseCsv(await f.text()), h = findHeader(r);
    setRows(r); setHead(h?.row ?? 0); setMap(h?.map ?? guessColumns(r[0] ?? []));
    if (!h) setErr("The column headings weren't found. Choose the columns below.");
  };
  const save = async () => {
    setBusy(true); setErr('');
    try { onDone(await post(`${base}/bank/${bank.id}/statement`, { lines: res!.lines.map(({ row, ...l }) => l) })); } catch (e) { setErr((e as Error).message); setBusy(false); }
  };
  const header = rows?.[head] ?? [];
  return (
    <Dialog title={`Import statement, ${bank.name}`} onClose={onClose}>
      <p className="lead" style={{ margin: 0 }}>Download the statement from your bank as CSV. An Excel file can be saved as CSV first. Lines already imported are skipped.</p>
      <div className="field"><label htmlFor="csv">Statement file</label><input id="csv" className="in" style={{ paddingTop: 8 }} type="file" accept=".csv,text/csv,text/plain" onChange={(e) => file(e.target.files?.[0])} /></div>
      {err && <Msg kind="bad">{err}</Msg>}
      {!rows && <FileStatement bankId={bank.id} onDone={onDone} />}
      {rows && map && <>
        <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))' }}>
          {FIELDS.map(([k, t]) => <div className="field" key={k}><label htmlFor={'c' + k}>{t}</label>
            <select id={'c' + k} className="in" value={map[k]} onChange={(e) => setMap({ ...map, [k]: Number(e.target.value) })}><option value={-1}>None</option>{header.map((h, i) => <option key={i} value={i}>{h || `Column ${i + 1}`}</option>)}</select></div>)}
        </div>
        {res && <>
          {res.errors.map((e) => <Msg key={e} kind="bad">{e}</Msg>)}
          {res.lines.length > 0 && <p>{res.lines.length} lines, {nice(res.lines[0].date)} to {nice(res.lines[res.lines.length - 1].date)}{res.reversed ? ', newest first in the file, turned round' : ''}. Money in {inr(res.lines.filter((l) => !l.amount.startsWith('-')).reduce((a, l) => a.plus(l.amount), parseMoney('0')).toFixed(2))}, money out {inr(res.lines.filter((l) => l.amount.startsWith('-')).reduce((a, l) => a.plus(l.amount), parseMoney('0')).abs().toFixed(2))}.</p>}
          {res.lines.length > 0 && <div className="tw"><table><thead><tr><th>Date</th><th>Description</th><th className="num">Amount</th><th className="num">Balance</th></tr></thead>
            <tbody>{res.lines.slice(0, 5).map((l) => <tr key={l.row}><td style={{ whiteSpace: 'nowrap' }}>{nice(l.date)}</td><td>{l.description}</td><td className="num">{signed(l.amount)}</td><td className="num">{fig(l.balance ?? '')}</td></tr>)}</tbody></table></div>}
        </>}
      </>}
      <div className="row" style={{ justifyContent: 'flex-end' }}><button className="btn" onClick={onClose}>Close</button><button className="btn pri" disabled={busy || !res?.lines.length || res.errors.length > 0} onClick={save}>{busy ? 'Importing…' : `Import ${res?.lines.length ?? ''} lines`}</button></div>
    </Dialog>
  );
}
