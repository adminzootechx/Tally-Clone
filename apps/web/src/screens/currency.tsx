import { FormEvent, useState } from 'react';
import { ApiError, nice, post, today, useGet } from '../api';
import { drcr, Empty, Load, Msg, Page, Text, useApp } from '../ui';

const plain = (r: string) => r.replace(/\.?0+$/, '');
const side = (cur: string, x: { dr: string; cr: string }) => (x.dr ? `${cur} ${x.dr} Dr` : x.cr ? `${cur} ${x.cr} Cr` : `${cur} 0.00`);

/** Exchange rates, balances held in other currencies, and the closing-rate revaluation. */
export function ForeignCurrency() {
  const { base, can, reloadMasters } = useApp();
  const [asOf, setAsOf] = useState(today()), [msg, setMsg] = useState<{ k: 'good' | 'bad'; t: string; id?: string } | null>(null), [busy, setBusy] = useState(false);
  const x = useGet<any>(can('report.view') && asOf ? `${base}/fx/exposure?asOf=${asOf}` : null), rates = useGet<any[]>(`${base}/fx/rates`);
  const revalue = async () => {
    setBusy(true); setMsg(null);
    try {
      const r = await post<any>(`${base}/fx/revaluations`, { date: asOf });
      setMsg({ k: 'good', t: `Revalued by ${r.voucher.number}. ${r.reversal.number} reverses it on ${nice(r.reversal.date)}.`, id: r.voucher.id }); x.reload(); reloadMasters();
    } catch (e) { setMsg({ k: 'bad', t: (e as Error).message }); }
    setBusy(false);
  };
  return (
    <Page title="Foreign currency" lead="Books stay in rupees. Ledgers kept in another currency also hold the original amount and the rate applied.">
      {msg && <Msg kind={msg.k}>{msg.t} {msg.id && <a href={'#/vouchers/' + msg.id}>Open it</a>}</Msg>}
      {can('report.view') && <section className="sched" aria-labelledby="fx-bal"><div className="sched-h"><h2 id="fx-bal">Balances in other currencies</h2></div>
        <div className="row" style={{ padding: 18, alignItems: 'end' }}><Text label="As at" type="date" value={asOf} set={setAsOf} />
          {can('voucher.reverse') && <button className="btn" disabled={busy || !asOf || !x.data?.ledgers.length} onClick={revalue}>Revalue at this date</button>}</div>
        <Load q={x}>{(r) => r.ledgers.length ? <div className="tw"><table><thead><tr><th>Ledger</th><th className="num">Balance</th><th className="num">In the books</th><th className="num">Rate</th><th className="num">At that rate</th><th className="num">Difference</th></tr></thead>
          <tbody>{r.ledgers.map((l: any) => <tr key={l.ledgerId}><td><a href={'#/ledgers/' + l.ledgerId}>{l.name}</a></td><td className="num">{side(l.currency, l.fx)}</td><td className="num">{drcr(l.booked)}</td>
            <td className="num">{l.rate ? <>{plain(l.rate)}<div className="muted">{nice(l.rateDate)}</div></> : 'Add a rate'}</td><td className="num">{l.value && drcr(l.value)}</td><td className="num">{l.difference && drcr(l.difference)}</td></tr>)}</tbody></table></div>
          : <Empty text="No foreign balances on this date. Set a currency when you create a party or bank ledger." />}</Load>
        <p className="hint" style={{ padding: '0 18px 14px' }}>Revaluing posts the difference as unrealised on this date and reverses it the next day. Bills keep the rate they were booked at.</p></section>}
      <section className="sched" aria-labelledby="fx-rates"><div className="sched-h"><h2 id="fx-rates">Exchange rates</h2></div>
        {can('voucher.create') && <NewRate onDone={() => { rates.reload(); x.reload(); }} />}
        <Load q={rates}>{(rs) => rs.length ? <div className="tw"><table><thead><tr><th>Date</th><th>Currency</th><th className="num">Rupees for one</th><th>Source</th></tr></thead>
          <tbody>{rs.map((r) => <tr key={r.id}><td>{nice(r.date)}</td><td>{r.currency}</td><td className="num">{plain(r.rate)}</td><td>{r.source}</td></tr>)}</tbody></table></div> : <Empty text="No rates saved yet." />}</Load></section>
    </Page>
  );
}

function NewRate({ onDone }: { onDone: () => void }) {
  const { base } = useApp();
  const [f, set] = useState({ currency: 'USD', date: today(), rate: '', source: '' }), [err, setErr] = useState<ApiError | null>(null), [busy, setBusy] = useState(false);
  const e = (k: string) => (err?.field === k ? err.message : undefined);
  const save = async (ev: FormEvent) => {
    ev.preventDefault(); setBusy(true); setErr(null);
    try { await post(`${base}/fx/rates`, f); set({ ...f, rate: '' }); onDone(); } catch (x) { setErr(x as ApiError); }
    setBusy(false);
  };
  return <form style={{ padding: 18, display: 'grid', gap: 12 }} onSubmit={save} noValidate>
    {err && !err.field && <Msg kind="bad">{err.message}</Msg>}
    <div className="grid"><Text label="Currency" value={f.currency} set={(v) => set({ ...f, currency: v.toUpperCase() })} maxLength={3} error={e('currency')} /><Text label="Date" type="date" value={f.date} set={(v) => set({ ...f, date: v })} error={e('date')} />
      <Text label="Rupees for one" inputMode="decimal" value={f.rate} set={(v) => set({ ...f, rate: v })} error={e('rate')} /><Text label="Source" value={f.source} set={(v) => set({ ...f, source: v })} maxLength={100} placeholder="RBI, your bank" error={e('source')} /></div>
    <div className="row"><button className="btn pri" disabled={busy || !f.rate || !f.source.trim()}>Add rate</button><span className="hint">Saved rates are kept as they are. To correct one, add it again for the same date.</span></div>
  </form>;
}
