import type React from 'react';
import { useRef, useState } from 'react';
import { ApiError, nice, post, today, useGet } from '../api';
import { Empty, fig, figOr0, inr, Load, Msg, Page, qty, Select, Text, Tick, useApp } from '../ui';
import { CostCentreReport } from './costs';
import { useFyStart } from './masters';

function CashFlow() {
  const [, , range, query] = useRange();
  const { base } = useApp();
  const q = useGet<any>(query ? `${base}/reports/cash-flow?${query}` : null);
  const side = (x: { dr: string; cr: string }) => (x.dr ? inr(x.dr) : x.cr ? `-${inr(x.cr)}` : inr('0'));
  return (
    <Page title="Cash Flow" lead="Where cash and bank money came from and went, by the ledgers on the other side of each entry." actions={<PrintBtn />}>
      {range}
      <div className="sched"><Load q={q}>{(r) => <div className="tw"><table>
        <thead><tr><th>Activity and ledger</th><th className="num">Inflow</th><th className="num">Outflow</th></tr></thead>
        <tbody><tr className="sub"><td>Cash and bank at the start</td><td className="num" colSpan={2}>{side(r.opening)}</td></tr>
          {r.sections.map((s: any) => [
            <tr key={s.key} className="sub"><td>{s.name} activities</td><td className="num">{fig(s.inflow)}</td><td className="num">{fig(s.outflow)}</td></tr>,
            ...s.rows.map((x: any) => <tr key={s.key + x.ledgerId}><td style={{ paddingLeft: 34 }}><a href={'#/ledgers/' + x.ledgerId}>{x.name}</a> <span className="muted">{x.groupName}</span></td><td className="num">{fig(x.inflow)}</td><td className="num">{fig(x.outflow)}</td></tr>),
            <tr key={s.key + 'net'}><td style={{ paddingLeft: 18 }}>Net from {s.name.toLowerCase()}</td><td className="num" colSpan={2}>{side(s.net)}</td></tr>,
          ])}</tbody>
        <tfoot><tr><td>Net change</td><td className="num" colSpan={2}><span>{side(r.net)}</span></td></tr>
          <tr><td>Cash and bank at the end</td><td className="num" colSpan={2}><span>{side(r.closing)}</span></td></tr></tfoot></table></div>}</Load></div>
    </Page>
  );
}

function CostCentres() {
  const [, , range, query] = useRange();
  return <CostCentreReport range={range} query={query} />;
}

const LIST: [string, string][] = [
  ['balance-sheet', 'Balance Sheet'], ['profit-loss', 'Profit and Loss'], ['trial-balance', 'Trial Balance'], ['day-book', 'Day Book'], ['cash-bank-book', 'Cash and Bank Book'], ['cash-flow', 'Cash Flow'],
  ['receivable', 'Money to collect'], ['payable', 'Money to pay'], ['cost-centres', 'Cost centres'], ['gst', 'GST'], ['health', 'Books health'],
];

export function Reports({ which }: { which: string }) {
  const R = { 'cash-flow': CashFlow, 'cost-centres': CostCentres, 'balance-sheet': BalanceSheet, 'profit-loss': ProfitLoss, 'trial-balance': TrialBalance, 'day-book': DayBook, 'cash-bank-book': CashBankBook, gst: Gst, health: Health }[which];
  return (
    <>
      <nav className="seg" aria-label="Reports" style={{ justifySelf: 'start' }}>{LIST.map(([k, t]) => <a key={k} href={'#/reports/' + k} aria-current={k === which ? 'page' : undefined}>{t}</a>)}</nav>
      {which === 'receivable' || which === 'payable' ? <Outstanding key={which} side={which} /> : R ? <R key={which} /> : <Msg kind="bad">No such report.</Msg>}
    </>
  );
}
const PrintBtn = () => <button className="btn" onClick={() => print()}>Print</button>;
function useRange(): [string, string, React.JSX.Element, string] {
  const [from, setFrom] = useState(useFyStart()), [to, setTo] = useState(today());
  const ok = from && to && from <= to;
  return [from, to, <div className="grid" style={{ maxWidth: 460 }}><Text label="From" type="date" value={from} set={setFrom} /><Text label="To" type="date" value={to} set={setTo} error={ok ? undefined : 'To must be after From.'} /></div>, ok ? `from=${from}&to=${to}` : ''];
}
function useAsOf(): [string, React.JSX.Element] {
  const [d, set] = useState(today());
  return [d, <div style={{ maxWidth: 220 }}><Text label="As at" type="date" value={d} set={set} /></div>];
}

type Node = { groupId: string; name: string; depth: number; amount: string; ledgers: { ledgerId: string; name: string; amount: string }[] };
function Side({ title, nodes, extra, total }: { title: string; nodes: Node[]; extra: [string, string][]; total: string }) {
  return (
    <div className="sched"><div className="sched-h"><h2>{title}</h2></div><table><tbody>
      {nodes.filter((n) => Number(n.amount) || n.ledgers.some((l) => Number(l.amount))).map((n) => [
        <tr key={n.groupId} className={n.depth ? '' : 'sub'}><td style={{ paddingLeft: 18 + n.depth * 16 }}>{n.name}</td><td className="num">{figOr0(n.amount)}</td></tr>,
        ...n.ledgers.filter((l) => Number(l.amount)).map((l) => <tr key={l.ledgerId + n.groupId}><td style={{ paddingLeft: 34 + n.depth * 16 }}>{l.ledgerId === 'stock' ? <a href="#/stock">{l.name}</a> : <a href={'#/ledgers/' + l.ledgerId}>{l.name}</a>}</td><td className="num" style={{ color: 'var(--ink-2)' }}>{figOr0(l.amount)}</td></tr>),
      ])}
      {extra.filter(([, v]) => Number(v)).map(([k, v]) => <tr key={k} className="sub"><td style={{ paddingLeft: 18 }}>{k}</td><td className="num">{figOr0(v)}</td></tr>)}
    </tbody></table><div className="tot"><span>Total</span><span>{inr(total)}</span></div></div>
  );
}
function BalanceSheet() {
  const { base } = useApp();
  const [d, pick] = useAsOf();
  const q = useGet<any>(d ? `${base}/reports/balance-sheet?asOf=${d}` : null);
  return (
    <Page title="Balance Sheet" lead={d && `What the business has and owes on ${nice(d)}.`} actions={<PrintBtn />}>{pick}
      <Load q={q}>{(x) => {
        const pl = x.profitAndLoss, loss = pl.total.startsWith('-'), od = x.openingDifference;
        return <>{Number(od.amount) > 0 && <Msg kind="warn">Opening balances differ by {inr(od.amount)}. Complete the opening balances of your ledgers and items; until then the difference is shown as its own line.</Msg>}
          <div className="halves even"><Side title="Liabilities" nodes={x.liabilities} total={x.totals.liabilities} extra={[...(loss ? [] : [['Profit and Loss A/c', pl.total] as [string, string]]), ...(od.side === 'liabilities' ? [['Difference in opening balances', od.amount] as [string, string]] : [])]} />
            <Side title="Assets" nodes={x.assets} total={x.totals.assets} extra={[...(loss ? [['Profit and Loss A/c (loss)', pl.total.slice(1)] as [string, string]] : []), ...(od.side === 'assets' ? [['Difference in opening balances', od.amount] as [string, string]] : [])]} /></div></>;
      }}</Load>
    </Page>
  );
}
function ProfitLoss() {
  const { base } = useApp();
  const [, , pick, range] = useRange();
  const q = useGet<any>(range ? `${base}/reports/profit-loss?${range}` : null);
  const block = (gs: any[]) => gs.map((g) => [<tr key={g.groupId} className="sub"><td style={{ paddingLeft: 18 + g.depth * 16 }}>{g.name}</td><td className="num">{figOr0(g.amount)}</td></tr>, ...g.ledgers.map((l: any) => <tr key={l.ledgerId}><td style={{ paddingLeft: 34 + g.depth * 16 }}><a href={'#/ledgers/' + l.ledgerId}>{l.name}</a></td><td className="num" style={{ color: 'var(--ink-2)' }}>{figOr0(l.amount)}</td></tr>)]);
  const one = (k: string, v: string) => !!Number(v) && <tr className="sub"><td style={{ paddingLeft: 18 }}><a href="#/stock">{k}</a></td><td className="num">{figOr0(v)}</td></tr>;
  return (
    <Page title="Profit and Loss" actions={<PrintBtn />}>{pick}
      <Load q={q}>{(x) => {
        const gp = x.trading.grossProfit, np = x.netProfit, word = (v: string, a: string) => `${a} ${v.startsWith('-') ? 'loss' : 'profit'}`;
        return <div style={{ display: 'grid', gap: 16, maxWidth: 820 }}>
          <div className="sched"><div className="sched-h"><h2>Trading</h2></div><table><tbody>{block(x.trading.income)}{one('Closing stock', x.trading.closingStock)}
            <tr><td colSpan={2} style={{ background: '#fafcfd' }} className="muted">Less</td></tr>{one('Opening stock', x.trading.openingStock)}{block(x.trading.expense)}</tbody></table><div className="tot"><span>{word(gp, 'Gross')}</span><span>{inr(gp.replace('-', ''))}</span></div></div>
          <div className="sched"><div className="sched-h"><h2>Other income and expenses</h2></div><table><tbody><tr className="sub"><td style={{ paddingLeft: 18 }}>{word(gp, 'Gross')} brought down</td><td className="num">{figOr0(gp)}</td></tr>{block(x.pl.income)}
            <tr><td colSpan={2} style={{ background: '#fafcfd' }} className="muted">Less</td></tr>{block(x.pl.expense)}</tbody></table><div className="tot"><span>{word(np, 'Net')}</span><span>{inr(np.replace('-', ''))}</span></div></div></div>;
      }}</Load>
    </Page>
  );
}
function TrialBalance() {
  const { base } = useApp();
  const [d, pick] = useAsOf();
  const q = useGet<any>(d ? `${base}/reports/trial-balance?asOf=${d}` : null);
  return (
    <Page title="Trial Balance" actions={<PrintBtn />}>{pick}
      <Load q={q}>{(x) => <div className="tw"><table><thead><tr><th>Particulars</th><th className="num">Debit</th><th className="num">Credit</th></tr></thead>
        <tbody>{x.rows.map((g: any) => [<tr key={g.groupId} className="sub"><td style={{ paddingLeft: 14 + g.depth * 16 }}>{g.name}</td><td className="num muted" /><td className="num" /></tr>,
          ...g.ledgers.filter((l: any) => Number(l.closing.dr) || Number(l.closing.cr)).map((l: any) => <tr key={l.ledgerId}><td style={{ paddingLeft: 30 + g.depth * 16 }}><a href={l.ledgerId === 'stock' ? '#/stock' : '#/ledgers/' + l.ledgerId}>{l.name}</a></td><td className="num">{fig(l.closing.dr)}</td><td className="num">{fig(l.closing.cr)}</td></tr>)])}
          {(Number(x.openingDifference.dr) > 0 || Number(x.openingDifference.cr) > 0) && <tr className="sub"><td>Difference in opening balances</td><td className="num">{fig(x.openingDifference.dr)}</td><td className="num">{fig(x.openingDifference.cr)}</td></tr>}</tbody>
        <tfoot><tr><td>Total</td><td className="num"><span>{figOr0(x.totals.dr)}</span></td><td className="num"><span>{figOr0(x.totals.cr)}</span></td></tr></tfoot></table></div>}</Load>
    </Page>
  );
}
function DayBook() {
  const { base } = useApp();
  const [, , pick, range] = useRange();
  const q = useGet<any[]>(range ? `${base}/reports/day-book?${range}` : null);
  return (
    <Page title="Day Book" actions={<PrintBtn />}>{pick}
      <Load q={q}>{(vs) => vs.length ? <div className="tw"><table><thead><tr><th>Date</th><th>Voucher</th><th>Ledger</th><th className="num">Debit</th><th className="num">Credit</th></tr></thead>
        <tbody>{vs.map((v) => v.entries.map((e: any, i: number) => <tr key={v.id + i} className={v.status === 'cancelled' ? 'void' : ''}><td style={{ whiteSpace: 'nowrap' }}>{i ? '' : nice(v.date)}</td><td style={{ whiteSpace: 'nowrap' }}>{i ? '' : <><a href={'#/vouchers/' + v.id}>{v.typeName} {v.number}</a>{v.status === 'cancelled' && <span className="stamp">VOID</span>}</>}</td><td className="strike">{e.ledgerName}</td><td className="num strike">{fig(e.dr)}</td><td className="num strike">{fig(e.cr)}</td></tr>))}</tbody></table></div> : <div className="sched"><Empty text="Nothing was entered in these dates." /></div>}</Load>
    </Page>
  );
}
function CashBankBook() {
  const { base } = useApp();
  const [, , pick, range] = useRange();
  const q = useGet<any>(range ? `${base}/reports/cash-bank-book?${range}` : null);
  return (
    <Page title="Cash and Bank Book" lead="Money moving through cash and bank accounts. Transfers between them appear in both accounts." actions={<PrintBtn />}>{pick}
      <Load q={q}>{(x) => <>
        <div className="sched"><div className="tw"><table><thead><tr><th>Account</th><th className="num">Opening</th><th className="num">Movement</th><th className="num">Closing</th></tr></thead>
          <tbody>{x.accounts.map((a: any) => <tr key={a.ledgerId}><td><a href={'#/ledgers/' + a.ledgerId}>{a.name}</a> <span className="muted">({a.kind})</span></td><td className="num">{figOr0(a.opening)}</td><td className="num">{figOr0(a.movement)}</td><td className="num">{figOr0(a.closing)}</td></tr>)}</tbody>
          <tfoot><tr><td>Total</td><td className="num"><span>{figOr0(x.totals.opening)}</span></td><td className="num"><span>{figOr0(x.totals.movement)}</span></td><td className="num"><span>{figOr0(x.totals.closing)}</span></td></tr></tfoot></table></div></div>
        {x.accounts.filter((a: any) => a.rows.length).map((a: any) => <div className="sched" key={a.ledgerId}><div className="sched-h"><h2>{a.name}</h2></div><div className="tw"><table><thead><tr><th>Date</th><th>Voucher</th><th>Details</th><th className="num">Debit</th><th className="num">Credit</th><th className="num">Balance</th></tr></thead>
          <tbody>{a.rows.map((r: any, i: number) => <tr key={`${r.voucherId}-${i}`}><td>{nice(r.date)}</td><td><a href={'#/vouchers/' + r.voucherId}>{r.typeName} {r.number}</a></td><td>{r.particulars}</td><td className="num">{fig(r.dr)}</td><td className="num">{fig(r.cr)}</td><td className="num">{figOr0(r.running)}</td></tr>)}</tbody></table></div></div>)}
      </>}</Load>
    </Page>
  );
}
function Outstanding({ side }: { side: 'receivable' | 'payable' }) {
  const { base } = useApp();
  const [d, pick] = useAsOf();
  const q = useGet<any>(d ? `${base}/reports/outstanding?side=${side}&asOf=${d}` : null);
  const amt = (p: any) => (side === 'receivable' ? (Number(p.dr) ? p.dr : `-${p.cr}`) : Number(p.cr) ? p.cr : `-${p.dr}`);
  return (
    <Page title={side === 'receivable' ? 'Money to collect' : 'Money to pay'} lead={side === 'receivable' ? 'Receivables, bill by bill.' : 'Payables, bill by bill.'} actions={<PrintBtn />}>{pick}
      <Load q={q}>{(x) => <div className="tw"><table><thead><tr><th>Party and bill</th><th>Bill date</th><th>Due</th><th>Late by</th><th className="num">Pending</th></tr></thead>
        <tbody>{x.parties.map((p: any) => [<tr key={p.ledgerId} className="sub"><td colSpan={4}><a href={'#/ledgers/' + p.ledgerId}>{p.name}</a></td><td className="num">{figOr0(amt(p.pending))}</td></tr>,
          ...p.bills.map((b: any) => <tr key={p.ledgerId + b.billName}><td style={{ paddingLeft: 30 }}>{b.billName}</td><td style={{ whiteSpace: 'nowrap' }}>{nice(b.billDate)}</td><td style={{ whiteSpace: 'nowrap' }}>{b.dueDate ? nice(b.dueDate) : 'Not set'}</td><td style={b.overdueDays > 90 ? { color: 'var(--owed-ink)', fontWeight: 600 } : undefined}>{b.overdueDays ? `${b.overdueDays} days` : ''}</td><td className="num">{figOr0(amt(b.pending))}</td></tr>)])}
          {!!Number(x.buckets.unallocated) && <tr className="sub"><td colSpan={4}>Not matched to bills</td><td className="num">{figOr0(x.buckets.unallocated)}</td></tr>}</tbody>
        <tfoot><tr><td colSpan={4}>Total</td><td className="num"><span>{figOr0(x.total)}</span></td></tr></tfoot></table></div>}</Load>
    </Page>
  );
}
const HEADS = ['igst', 'cgst', 'sgst', 'cess'] as const, HN = { igst: 'IGST', cgst: 'CGST', sgst: 'SGST', cess: 'Cess' };
const SEC: Record<string, string> = { outward: 'Sales less credit notes', outwardReverseCharge: 'Sales under reverse charge', inward: 'Purchases less debit notes', inwardReverseCharge: 'Purchases under reverse charge' };
function Gst() {
  const { regs } = useApp();
  const [view, setView] = useState<'summary' | 'gstr1' | 'gstr3b'>('summary');
  const [reg, setReg] = useState(regs[0]?.id ?? '');
  if (!reg) return <Page title="GST"><div className="sched"><Empty text="Add your GSTIN to see GST figures."><a className="btn pri" href="#/setup">Add GSTIN</a></Empty></div></Page>;
  const pick = <div className="seg" role="group" aria-label="GST view">{([['summary', 'Summary'], ['gstr1', 'GSTR-1'], ['gstr3b', 'GSTR-3B']] as const).map(([k, t]) => <button key={k} aria-pressed={view === k} onClick={() => setView(k)}>{t}</button>)}</div>;
  return view === 'summary' ? <GstSummary reg={reg} setReg={setReg} pick={pick} /> : <Return key={view} which={view} reg={reg} setReg={setReg} pick={pick} />;
}

const MONTHS = (() => {
  const d = today(), out: [string, string][] = [];
  for (let y = +d.slice(0, 4), m = +d.slice(5, 7), i = 0; i < 18; i++, m = m === 1 ? 12 : m - 1, y = m === 12 ? y - 1 : y) {
    const k = `${y}-${String(m).padStart(2, '0')}`;
    out.push([k, new Date(k + '-01T00:00:00Z').toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' })]);
  }
  return out;
})();
/** Last finished month by default: that is the one being filed. */
const lastMonth = () => MONTHS[1][0];

function Return({ which, reg, setReg, pick }: { which: 'gstr1' | 'gstr3b'; reg: string; setReg: (v: string) => void; pick: React.ReactNode }) {
  const { base, regs } = useApp();
  const [month, setMonth] = useState(lastMonth());
  const q = useGet<any>(`${base}/reports/${which}?month=${month}&gstRegistrationId=${reg}`);
  const gstin = regs.find((r) => r.id === reg)?.gstin ?? '';
  const name = which === 'gstr1' ? 'GSTR-1' : 'GSTR-3B';
  const download = (json: unknown) => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(json)], { type: 'application/json' }));
    a.download = `${name}_${gstin}_${month.slice(5)}${month.slice(0, 4)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };
  return (
    <Page title={name} lead={which === 'gstr1' ? 'Sales and credit notes of the month, arranged as the return asks.' : 'Summary return: tax on sales, purchases under reverse charge, and input credit.'}
      actions={<>{pick}<Load q={q}>{(x) => <button className="btn pri" onClick={() => download(x.json)}>Download JSON</button>}</Load></>}>
      <div className="grid" style={{ maxWidth: 560 }}><Select label="GSTIN" value={reg} set={setReg} options={regs.map((r): [string, string] => [r.id, `${r.label ?? r.stateName} · ${r.gstin}`])} /><Select label="Month" value={month} set={setMonth} options={MONTHS} /></div>
      <Load q={q}>{(x) => <>
        {x.warnings.map((w: string) => <Msg key={w} kind="warn">{w}</Msg>)}
        <div className="sched"><div className="tw"><table><thead><tr><th>Table</th>{which === 'gstr1' && <th className="num">Documents</th>}<th className="num">Taxable</th><th className="num">IGST</th><th className="num">CGST</th><th className="num">SGST</th><th className="num">Cess</th></tr></thead>
          <tbody>{x.summary.map((s: any) => <tr key={s.section + s.label}><td>{s.label}</td>{which === 'gstr1' && <td className="num">{s.count}</td>}{['taxable', 'igst', 'cgst', 'sgst', 'cess'].map((h) => <td key={h} className="num">{figOr0(s[h])}</td>)}</tr>)}</tbody>
          {which === 'gstr3b' && <tfoot><tr><td>Tax due on sales and reverse charge</td><td /><td className="num"><span>{figOr0(x.payable.igst)}</span></td><td className="num"><span>{figOr0(x.payable.cgst)}</span></td><td className="num"><span>{figOr0(x.payable.sgst)}</span></td><td className="num"><span>{figOr0(x.payable.cess)}</span></td></tr></tfoot>}
          </table>{!x.summary.length && <Empty text="No invoices for this GSTIN in this month." />}</div></div>
        {which === 'gstr1' && <p className="muted">{x.documents.issued} documents issued, {x.documents.cancelled} cancelled.</p>}
        <Msg kind="warn">Before your first filing from FileIt, open this file in the GST Offline Tool to check it. The portal's file format isn't published, so it is matched to what the tool exports.</Msg>
      </>}</Load>
    </Page>
  );
}

function GstSummary({ reg, setReg, pick }: { reg: string; setReg: (v: string) => void; pick: React.ReactNode }) {
  const { base, regs, can } = useApp();
  const [from, setFrom] = useState(today().slice(0, 8) + '01'), [to, setTo] = useState(today());
  const q = useGet<any>(reg && from <= to ? `${base}/reports/gst?from=${from}&to=${to}&gstRegistrationId=${reg}` : null);
  const [msg, setMsg] = useState<{ k: 'good' | 'bad'; t: string } | null>(null);
  const key = useRef(crypto.randomUUID());
  const setOff = async () => {
    try { const r = await post(`${base}/gst/set-off`, { date: to, gstRegistrationId: reg }, key.current); key.current = crypto.randomUUID(); setMsg({ k: 'good', t: `Credit set off in journal ${r.number}.` }); q.reload(); } catch (e) { setMsg({ k: 'bad', t: (e as ApiError).message }); }
  };
  const row = (name: string, o: any) => <tr key={name}><td>{name}</td>{HEADS.map((h) => <td key={h} className="num">{figOr0(o[h])}</td>)}</tr>;
  const heads = <>{HEADS.map((h) => <th key={h} className="num">{HN[h]}</th>)}</>;
  return (
    <Page title="GST" lead="Tax on invoices for any dates, and what is owed against the credit in your ledgers." actions={<>{pick}<PrintBtn /></>}>
      <div className="grid" style={{ maxWidth: 760 }}><Select label="GSTIN" value={reg} set={setReg} options={regs.map((r): [string, string] => [r.id, `${r.label ?? r.stateName} · ${r.gstin}`])} /><Text label="From" type="date" value={from} set={setFrom} /><Text label="To" type="date" value={to} set={setTo} /></div>
      {msg && <Msg kind={msg.k}>{msg.t}</Msg>}
      <Load q={q}>{(x) => <>
        <div className="sched"><div className="sched-h"><h2>From invoices in these dates</h2></div><div className="tw"><table><thead><tr><th>Section</th><th className="num">Taxable</th>{heads}<th className="num">Credit allowed</th></tr></thead>
          <tbody>{[...x.sections].sort((a: any, b: any) => b.section.localeCompare(a.section)).map((s: any) => <tr key={s.section}><td>{SEC[s.section]}</td><td className="num">{figOr0(s.taxable)}</td>{HEADS.map((h) => <td key={h} className="num">{figOr0(s[h])}</td>)}<td className="num">{s.section.startsWith('inward') ? figOr0(s.eligibleTax) : ''}</td></tr>)}</tbody></table>{!x.sections.length && <Empty text="No GST invoices in these dates." />}</div></div>
        <div className="sched"><div className="sched-h"><h2>What to pay on {nice(to)}</h2>{can('voucher.alter_any') && <button className="btn" onClick={setOff}>Post credit set-off</button>}</div><div className="tw"><table><thead><tr><th>From ledgers, all dates up to then</th>{heads}</tr></thead>
          <tbody>{row('Output tax owed', x.ledgers.output)}{row('Input credit available', x.ledgers.input)}{row('Credit left after set-off', x.setOff.creditLeft)}{row('Reverse charge, cash only', x.ledgers.reverseChargePayable)}</tbody><tfoot><tr><td>Output tax to pay in cash</td>{HEADS.map((h) => <td key={h} className="num"><span>{figOr0(x.setOff.cash[h])}</span></td>)}</tr></tfoot></table></div></div>
        <div className="halves">
          <div className="sched"><div className="sched-h"><h2>Sales by rate</h2></div><div className="tw"><table><thead><tr><th>Rate</th><th>Supply</th><th className="num">Taxable</th><th className="num">Tax</th></tr></thead><tbody>{x.outwardByRate.map((r: any) => <tr key={r.rate + r.interState}><td>{r.rate}%</td><td>{r.interState ? 'Other state' : 'Same state'}</td><td className="num">{figOr0(r.taxable)}</td><td className="num">{r.interState ? figOr0(r.igst) : `${figOr0(r.cgst)} + ${figOr0(r.sgst)}`}</td></tr>)}</tbody></table></div></div>
          <div className="sched"><div className="sched-h"><h2>Sales by HSN</h2></div><div className="tw"><table><thead><tr><th>HSN</th><th>Rate</th><th className="num">Quantity</th><th className="num">Taxable</th><th className="num">Tax</th></tr></thead><tbody>{x.outwardByHsn.map((r: any) => <tr key={r.hsn + r.unit + r.rate}><td>{r.hsn || 'Not set'}</td><td>{r.rate}%</td><td className="num">{qty(r.qty)} {r.unit}</td><td className="num">{figOr0(r.taxable)}</td><td className="num">{figOr0(r.tax)}</td></tr>)}</tbody></table></div></div>
        </div></>}</Load>
    </Page>
  );
}
function Health() {
  const { base } = useApp();
  const [d, pick] = useAsOf();
  const q = useGet<any[]>(d ? `${base}/reports/health?asOf=${d}` : null);
  return (
    <Page title="Books health" lead="Each line is worked out by two separate routes. They must give the same answer.">{pick}
      <Load q={q}>{(cs) => <>{cs.every((c) => c.ok) ? <Msg kind="good">All {cs.length} checks agree.</Msg> : <Msg kind="bad">{cs.filter((c) => !c.ok).length} of {cs.length} checks don't agree.</Msg>}
        <div className="tw"><table><thead><tr><th>Check</th><th className="num">One way</th><th className="num">Another way</th><th>Result</th></tr></thead>
          <tbody>{cs.map((c) => <tr key={c.id}><td>{c.label}{c.details.length > 0 && <div className="err">{c.details.slice(0, 5).join(', ')}</div>}</td><td className="num">{c.expected.includes('.') ? inr(c.expected) : c.expected}</td><td className="num">{c.actual.includes('.') ? inr(c.actual) : c.actual}</td><td>{c.ok ? <span className="bal y"><Tick label="" /> Agrees</span> : <span className="err">Differs</span>}</td></tr>)}</tbody></table></div></>}</Load>
    </Page>
  );
}
