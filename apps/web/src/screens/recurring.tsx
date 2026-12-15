import { parseMoney, toMoneyString } from '@bahi/shared';
import { FormEvent, useState } from 'react';
import { ApiError, call, nice, post, today, useGet } from '../api';
import { Dialog, Empty, inr, Load, Msg, Page, Select, Text, useApp } from '../ui';

const FREQ: [string, string][] = [['monthly', 'Every month'], ['quarterly', 'Every quarter'], ['yearly', 'Every year'], ['weekly', 'Every week']];
const freqName = (f: string) => FREQ.find(([k]) => k === f)?.[1] ?? f;
const amountOf = (v: any) => toMoneyString(v.lines.reduce((s: ReturnType<typeof parseMoney>, l: any) => (l.dr ? s.plus(parseMoney(l.dr)) : s), parseMoney('0')));

/** Rent, salaries, software, fees: entries that come back on a schedule. Due ones wait for a person to post them. */
export function Recurring() {
  const { base, can, go } = useApp();
  const q = useGet<any[]>(`${base}/recurring`);
  const [msg, setMsg] = useState<{ k: 'good' | 'bad'; t: string } | null>(null), [busy, setBusy] = useState('');
  const act = async (r: any, what: 'post' | 'skip' | 'pause' | 'resume') => {
    setBusy(r.id); setMsg(null);
    try {
      if (what === 'post') { const x = await post<any>(`${base}/recurring/${r.id}/post`, {}); setMsg({ k: 'good', t: `${r.name} posted as ${x.voucher.number}.` }); }
      else if (what === 'skip') { await post(`${base}/recurring/${r.id}/skip`, {}); setMsg({ k: 'good', t: `${r.name} skipped for ${nice(r.nextDate)}.` }); }
      else await call('PATCH', `${base}/recurring/${r.id}`, { active: what === 'resume' });
      q.reload();
    } catch (e) { setMsg({ k: 'bad', t: (e as Error).message }); }
    setBusy('');
  };
  return (
    <Page title="Recurring entries" lead="Rent, salaries, software and other entries that come back. When one falls due it waits here; posting it uses today's limits and locks." actions={<a className="btn" href="#/vouchers">Vouchers</a>}>
      {msg && <Msg kind={msg.k}>{msg.t}</Msg>}
      <div className="sched"><Load q={q}>{(rows) => rows.length ? <div className="tw"><table>
        <thead><tr><th>Entry</th><th>Repeats</th><th className="num">Amount</th><th>Next</th><th><span className="sr">Actions</span></th></tr></thead>
        <tbody>{rows.map((r) => { const due = r.active && r.nextDate && r.nextDate <= today(); return <tr key={r.id}>
          <td>{r.name}{r.lastVoucherId && <div><a className="muted" href={'#/vouchers/' + r.lastVoucherId}>Last posted</a></div>}</td>
          <td>{freqName(r.frequency)}{r.frequency !== 'weekly' ? `, on day ${r.day}` : ''}{r.endDate ? ` until ${nice(r.endDate)}` : ''}</td>
          <td className="num">{inr(amountOf(r.voucher))}</td>
          <td>{!r.nextDate ? 'Ended' : !r.active ? `Paused (${nice(r.nextDate)})` : <>{nice(r.nextDate)}{due && <span className="stamp">DUE</span>}</>}</td>
          <td>{can('voucher.create') && r.nextDate && <div className="row" style={{ justifyContent: 'flex-end' }}>
            {r.active && due && <button className="btn pri" disabled={busy === r.id} onClick={() => act(r, 'post')}>Post {nice(r.nextDate)}</button>}
            {r.active && <button className="btn" disabled={busy === r.id} onClick={() => act(r, 'skip')}>Skip</button>}
            <button className="btn plain" disabled={busy === r.id} onClick={() => act(r, r.active ? 'pause' : 'resume')}>{r.active ? 'Pause' : 'Resume'}</button></div>}</td>
        </tr>; })}</tbody></table></div>
        : <Empty text="Open any voucher and choose Repeat to make it recurring.">{can('voucher.create') && <button className="btn pri" onClick={() => go('/vouchers/new/payment')}>New voucher</button>}</Empty>}</Load></div>
    </Page>
  );
}

/** Saves a voucher as a recurring template. */
export function RepeatDialog({ v, onClose }: { v: any; onClose: () => void }) {
  const { base, go } = useApp();
  const next = (() => { const d = new Date(v.date + 'T00:00:00Z'); d.setUTCMonth(d.getUTCMonth() + 1); return d.toISOString().slice(0, 10); })();
  const [f, set] = useState({ name: v.narration || '', frequency: 'monthly', day: String(Number(v.date.slice(8))), startDate: next, endDate: '' });
  const [err, setErr] = useState<ApiError | null>(null), [busy, setBusy] = useState(false);
  const e = (k: string) => (err?.field === k ? err.message : undefined);
  const submit = async (ev: FormEvent) => {
    ev.preventDefault(); setBusy(true); setErr(null);
    try {
      await post(`${base}/recurring`, { name: f.name, frequency: f.frequency, day: Number(f.day), startDate: f.startDate, endDate: f.endDate || undefined,
        voucher: { voucherTypeId: v.voucherTypeId, narration: v.narration, ...(v.partyLedgerId ? { partyLedgerId: v.partyLedgerId } : {}),
          lines: v.lines.map((l: any) => ({ ledgerId: l.ledgerId, ...(l.dr ? { dr: l.dr } : { cr: l.cr }), ...(l.costs?.length ? { costs: l.costs.map((c: any) => ({ centreId: c.centreId, amount: c.amount })) } : {}), ...(l.paymentMode ? { paymentMode: l.paymentMode } : {}) })) } });
      go('/vouchers/recurring');
    } catch (x) { setErr(x as ApiError); setBusy(false); }
  };
  return <Dialog title={`Repeat ${v.number}`} onClose={onClose}><form style={{ display: 'grid', gap: 16 }} onSubmit={submit} noValidate>
    {err && !['name', 'frequency', 'day', 'startDate', 'endDate'].includes(err.field ?? '') && <Msg kind="bad">{err.message}</Msg>}
    <Text label="Name" value={f.name} set={(x) => set({ ...f, name: x })} error={e('name')} placeholder="Office rent" autoFocus maxLength={200} />
    <div className="grid"><Select label="Repeats" value={f.frequency} set={(x) => set({ ...f, frequency: x })} options={FREQ} />
      {f.frequency !== 'weekly' && <Text label="On day of the month" inputMode="numeric" value={f.day} set={(x) => set({ ...f, day: x.replace(/\D/g, '') })} error={e('day')} hint="31 means the last day of each month." />}</div>
    <div className="grid"><Text label="First due on" type="date" value={f.startDate} set={(x) => set({ ...f, startDate: x })} error={e('startDate')} /><Text label="Last on (optional)" type="date" value={f.endDate} set={(x) => set({ ...f, endDate: x })} error={e('endDate')} /></div>
    <p className="hint">Bill references and cheque numbers are not repeated. Nothing posts by itself: due entries wait under Recurring entries.</p>
    <div className="row" style={{ justifyContent: 'flex-end' }}><button type="button" className="btn" onClick={onClose}>Close</button><button className="btn pri" disabled={busy || !f.name.trim()}>Save recurring entry</button></div>
  </form></Dialog>;
}

/** A line on the voucher list when entries are waiting. */
export function DueReminder() {
  const { base } = useApp();
  const q = useGet<any[]>(`${base}/recurring?dueBy=${today()}`);
  const n = q.data?.reduce((s, r) => s + r.dueCount, 0) ?? 0;
  return n ? <Msg kind="warn">{n === 1 ? '1 recurring entry is' : `${n} recurring entries are`} due. <a href="#/vouchers/recurring">Review and post</a></Msg> : null;
}
