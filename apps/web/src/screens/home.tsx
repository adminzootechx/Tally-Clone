import { formatINR } from '@bahi/shared';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { monthName, nice, today, useGet } from '../api';
import { drcr, Empty, fig, inr, Load, Page, Tick, useApp } from '../ui';

const num = (b: { dr: string; cr: string }) => (Number(b.cr) ? `-${inr(b.cr)}` : inr(b.dr || '0'));

export function Home() {
  const { base, company, regs, can, ledgers } = useApp();
  const d = today(), m = d.slice(0, 7) + '-01';
  const cash = useGet(`${base}/dashboard/liquidity`), rec = useGet(`${base}/dashboard/receivables`), pay = useGet(`${base}/dashboard/payables`);
  const pnl = useGet(`${base}/dashboard/pnl-trend`), last = useGet<any>(`${base}/vouchers?limit=8`);
  const health = useGet<any[]>(can('report.view') ? `${base}/reports/health` : null);
  const [reg, setReg] = useState(regs[0]?.id ?? '');
  const gst = useGet(reg && can('report.view') ? `${base}/reports/gst?from=${m}&to=${d}&gstRegistrationId=${reg}` : null);
  const needs = ledgers.length < 8;
  return (
    <Page title={`Position as at ${nice(d)}`}
      lead={<>Ticked figures are reconciled.{company.lockedUntil ? ` Books are locked up to ${nice(company.lockedUntil)}.` : ''}</>}
      actions={can('voucher.create') && <><a className="btn" href="#/sales/new">New invoice <span className="kbd">F8</span></a><a className="btn pri desk" href="#/vouchers/new/payment"><Plus size={18} aria-hidden /> New voucher</a></>}>
      {needs && can('masters.manage') && (
        <section className="panel" aria-labelledby="st"><h2 id="st">Start here</h2>
          <div className="row"><a className="btn" href="#/ledgers">Add your bank, customers and suppliers</a>{!regs.length && <a className="btn" href="#/setup">Add your GSTIN</a>}<a className="btn" href="#/stock">Add items</a></div></section>
      )}
      <section className="scheds" aria-label="Position">
        <article className="sched"><div className="sched-h"><h2>Cash and bank</h2></div>
          <Load q={cash}>{(x: any) => <>{x.rows.map((r: any) => <a className="ln" key={r.ledgerId} href={'#/ledgers/' + r.ledgerId}><span>{r.name}{r.last4 ? ` ··${r.last4}` : ''}</span><span>{num(r.balance)}{r.reconciled && <Tick label="Reconciled" />}</span></a>)}
            <div className="tot"><span>Total</span><span>{num(x.total)}</span></div></>}</Load></article>
        <article className="sched"><div className="sched-h"><h2>Money to collect</h2><span>Receivables</span></div>
          <Load q={rec}>{(x: any) => <>
            <div className="ln"><span>Not due</span><span>{inr(x.buckets.notDue)}</span></div><div className="ln"><span>1 to 30 days late</span><span>{inr(x.buckets.d1_30)}</span></div>
            <div className="ln"><span>31 to 90 days late</span><span>{inr(x.buckets.d31_90)}</span></div>
            <div className={`ln ${Number(x.buckets.d90Plus) ? 'owed' : ''}`}><span>Over 90 days late</span><span>{inr(x.buckets.d90Plus)}</span></div>
            {!!Number(x.buckets.unallocated) && <div className="ln"><span>Not matched to bills</span><span>{inr(x.buckets.unallocated)}</span></div>}
            <a className="tot" href="#/reports/receivable"><span>Total</span><span>{inr(x.total)}</span></a></>}</Load></article>
        <article className="sched"><div className="sched-h"><h2>Money to pay</h2><span>{pay.data && Number(pay.data.dueThisWeek) > 0 ? `${inr(pay.data.dueThisWeek)} late or due in 7 days` : 'Payables'}</span></div>
          <Load q={pay}>{(x: any) => <>
            <div className="ln"><span>Not due</span><span>{inr(x.buckets.notDue)}</span></div><div className="ln"><span>1 to 30 days late</span><span>{inr(x.buckets.d1_30)}</span></div>
            <div className="ln"><span>31 to 90 days late</span><span>{inr(x.buckets.d31_90)}</span></div>
            <div className={`ln ${Number(x.buckets.d90Plus) ? 'owed' : ''}`}><span>Over 90 days late</span><span>{inr(x.buckets.d90Plus)}</span></div>
            {!!Number(x.buckets.unallocated) && <div className="ln"><span>Not matched to bills</span><span>{inr(x.buckets.unallocated)}</span></div>}
            <a className="tot" href="#/reports/payable"><span>Total</span><span>{inr(x.total)}</span></a></>}</Load></article>
        <article className="sched"><div className="sched-h"><h2>GST, {monthName(d)}</h2>
          {regs.length > 1 && <select className="in" style={{ width: 140 }} aria-label="GSTIN" value={reg} onChange={(e) => setReg(e.target.value)}>{regs.map((r) => <option key={r.id} value={r.id}>{r.label ?? r.stateName}</option>)}</select>}</div>
          {!reg ? <Empty text="Add a GSTIN to see tax here."><a className="btn" href="#/setup">Add GSTIN</a></Empty> : <Load q={gst}>{(x: any) => {
            const add = (o: any) => ['igst', 'cgst', 'sgst', 'cess'].reduce((a, k) => a + BigInt(o[k].replace('.', '')), 0n);
            const p = (v: bigint) => `${v < 0n ? '-' : ''}${(v < 0n ? -v : v) / 100n}.${String((v < 0n ? -v : v) % 100n).padStart(2, '0')}`;
            return <><div className="ln"><span>Output tax owed</span><span>{inr(p(add(x.ledgers.output)))}</span></div><div className="ln"><span>Less input credit used</span><span>{inr(p(add(x.setOff.cash) - add(x.ledgers.output)))}</span></div>
              <div className="ln"><span>Reverse charge, cash only</span><span>{inr(p(add(x.ledgers.reverseChargePayable)))}</span></div>
              <a className="tot" href="#/reports/gst"><span>To pay in cash</span><span>{inr(p(add(x.setOff.cash) + add(x.ledgers.reverseChargePayable)))}</span></a></>;
          }}</Load>}</article>
      </section>
      <div className="two">
        <article className="sched"><div className="sched-h"><h2>Income and expenses, year to date</h2><div className="row"><span className="key a"><i />Income</span><span className="key"><i />Expenses</span></div></div>
          <Load q={pnl}>{(x: any) => <div style={{ padding: 18, display: 'grid', gap: 18 }}>
            <div className="row" style={{ gap: 32 }}><div><div className="muted">Net {x.netProfit.startsWith('-') ? 'loss' : 'profit'}</div><div className="fig">{inr(x.netProfit.replace('-', ''))}</div></div>
              <div><div className="muted">Income</div><b>{inr(x.income)}</b></div><div><div className="muted">Expenses</div><b>{inr(x.expense)}</b></div>{!!Number(x.stockChange) && <div><div className="muted">Change in stock</div><b>{inr(x.stockChange)}</b></div>}</div>
            <Bars months={x.months} /></div>}</Load></article>
        <article className="sched"><div className="sched-h"><h2>Books health</h2></div>
          <Load q={health}>{(cs) => {
            const bad = cs.filter((c) => !c.ok);
            return <>{(bad.length ? bad : cs.slice(0, 6)).map((c) => <div className={`ln ${c.ok ? '' : 'owed'}`} key={c.id}><span title={c.label}>{c.label}</span><span>{c.ok ? <Tick label="Agrees" /> : 'Check'}</span></div>)}
              <a className="tot" href="#/reports/health"><span>{bad.length ? `${bad.length} to check` : 'All agree'}</span><span>{cs.length - bad.length} of {cs.length}</span></a></>;
          }}</Load></article>
      </div>
      <article className="sched"><div className="sched-h"><h2>Recent vouchers</h2><a href="#/vouchers">All vouchers</a></div>
        <Load q={last}>{(x: any) => { const v = x.data ?? x; return v.length ? <VoucherTable rows={v} /> : <Empty text="No vouchers yet. Press F5 for a payment or F8 for an invoice." />; }}</Load></article>
    </Page>
  );
}

export function VoucherTable({ rows }: { rows: any[] }) {
  const { go } = useApp();
  const link = (v: any) => (['sales', 'credit_note'].includes(v.baseType) ? '/sales/' : ['purchase', 'debit_note'].includes(v.baseType) ? '/purchases/' : '/vouchers/') + v.id;
  return (
    <div className="tw"><table>
      <thead><tr><th>Date</th><th className="opt">Type</th><th>Number</th><th>Party</th><th className="opt">Entered by</th><th className="num">Amount</th></tr></thead>
      <tbody>{rows.map((v) => (
        <tr key={v.id} className={`go ${v.status === 'cancelled' ? 'void' : ''}`} onClick={() => go(link(v))}>
          <td style={{ whiteSpace: 'nowrap' }}>{nice(v.date)}</td><td className="opt">{v.typeName}</td><td style={{ whiteSpace: 'nowrap' }}><a href={'#' + link(v)} onClick={(e) => e.stopPropagation()}>{v.number}</a>{v.status === 'cancelled' && <span className="stamp">VOID</span>}</td>
          <td className="strike">{v.party}</td><td className="opt">{v.enteredBy}</td><td className="num strike">{fig(v.amount)}</td>
        </tr>))}</tbody>
    </table></div>
  );
}

function Bars({ months }: { months: { month: string; income: string; expense: string }[] }) {
  // Heights only; every printed figure comes from the exact string.
  const top = Math.max(1, ...months.flatMap((m) => [Number(m.income), Number(m.expense)]));
  const h = (v: string) => `${Math.max(0, (Number(v) / top) * 100)}%`;
  return (
    <div><div className="bars" role="img" aria-label={months.map((m) => `${monthName(m.month)}: income ${formatINR(m.income)}, expenses ${formatINR(m.expense)}`).join('; ')}>
      {months.map((m) => <div key={m.month} title={`${monthName(m.month)}: income ${formatINR(m.income)}, expenses ${formatINR(m.expense)}`}><i style={{ height: h(m.income) }} /><i style={{ height: h(m.expense) }} /></div>)}</div>
      <div className="months" aria-hidden="true">{months.map((m) => <span key={m.month}>{monthName(m.month)}</span>)}</div></div>
  );
}
export { drcr };
