import { fyOf, parseMoney, splitDrCr, toMoneyString } from '@bahi/shared';
import type Decimal from 'decimal.js';
import { sql, Transaction } from 'kysely';
import { AppError } from '../common/app-error';
import { addDays } from '../common/validate';
import type { DB } from '../db/database';
import { stockTotals } from '../stock/stock.service';
import { ledgerBalances } from './balances';

type Tx = Transaction<DB>;
type G = { id: string; name: string; parent_id: string | null; nature: 'asset' | 'liability' | 'income' | 'expense'; affects_gross_profit: boolean; behaves_as: string | null };
type L = { id: string; name: string; group_id: string; opening_amount: string; is_system: boolean };
const ZERO = () => parseMoney('0.00');
const money = (d: Decimal) => toMoneyString(d);
const sum = (xs: Decimal[]) => xs.reduce((a, b) => a.plus(b), ZERO());

/** Chart of accounts of a company as a tree; group rollups are done here in Decimal. */
async function chart(tx: Tx, companyId: string) {
  const groups = await tx.selectFrom('groups').select(['id', 'name', 'parent_id', 'nature', 'affects_gross_profit', 'behaves_as'])
    .where('company_id', '=', companyId).orderBy('name').execute() as G[];
  const ledgers = await tx.selectFrom('ledgers').select(['id', 'name', 'group_id', 'opening_amount', 'is_system'])
    .where('company_id', '=', companyId).orderBy('name').execute() as L[];
  const co = await tx.selectFrom('companies').select(['fy_start_month']).where('id', '=', companyId).executeTakeFirstOrThrow();
  const kids = new Map<string | null, G[]>();
  for (const g of groups) kids.set(g.parent_id, [...(kids.get(g.parent_id) ?? []), g]);
  const own = new Map<string, L[]>();
  for (const l of ledgers) own.set(l.group_id, [...(own.get(l.group_id) ?? []), l]);
  const nature = new Map(ledgers.map((l) => [l.id, groups.find((g) => g.id === l.group_id)!.nature]));
  const groupOf = new Map(groups.map((g) => [g.id, g]));
  const sys = ledgers.filter((l) => l.is_system); // the P&L A/c is the only seeded system ledger; it may be renamed
  if (sys.length !== 1) {
    console.error(`Expected exactly one system ledger, found ${sys.length} (company ${companyId})`);
    throw new AppError('INTERNAL', 'Something went wrong on our side. Please try again.', 500);
  }
  const pl = sys[0];
  return { groups, ledgers, kids, own, nature, groupOf, plId: pl.id, fyMonth: co.fy_start_month, roots: kids.get(null) ?? [] };
}
type Chart = Awaited<ReturnType<typeof chart>>;

/** Signed (Dr +) total of a group and its descendants. `skip` leaves one ledger out. */
function rollup(c: Chart, g: G, bal: Map<string, Decimal>, skip?: string): Decimal {
  const own = sum((c.own.get(g.id) ?? []).filter((l) => l.id !== skip).map((l) => bal.get(l.id) ?? ZERO()));
  return own.plus(sum((c.kids.get(g.id) ?? []).map((k) => rollup(c, k, bal, skip))));
}
const hasLedger = (c: Chart, g: G, skip?: string): boolean =>
  (c.own.get(g.id) ?? []).some((l) => l.id !== skip) || (c.kids.get(g.id) ?? []).some((k) => hasLedger(c, k, skip));

/** Depth-first rows for groups of `rootNature`; `fmt` shapes each amount. */
function rows<T>(c: Chart, roots: G[], bal: Map<string, Decimal>, fmt: (d: Decimal) => T, skip?: string) {
  const out: { groupId: string; name: string; depth: number; closing: T; ledgers: { ledgerId: string; name: string; closing: T }[] }[] = [];
  const walk = (g: G, depth: number) => {
    if (!hasLedger(c, g, skip)) return;
    out.push({
      groupId: g.id, name: g.name, depth, closing: fmt(rollup(c, g, bal, skip)),
      ledgers: (c.own.get(g.id) ?? []).filter((l) => l.id !== skip).map((l) => ({ ledgerId: l.id, name: l.name, closing: fmt(bal.get(l.id) ?? ZERO()) })),
    });
    (c.kids.get(g.id) ?? []).forEach((k) => walk(k, depth + 1));
  };
  roots.forEach((g) => walk(g, 0));
  return out;
}

/** Shows stock as a line under Stock-in-Hand. It is not a ledger: the value comes from the stock ledger. */
const STOCK = 'stock';
function addStockLine(c: Chart, bal: Map<string, Decimal>, name: string, value: Decimal) {
  if (value.isZero()) return;
  const g = c.groups.find((x) => x.behaves_as === 'stock')!;
  c.own.set(g.id, [{ id: STOCK, name, group_id: g.id, opening_amount: '0.00', is_system: false }, ...(c.own.get(g.id) ?? [])]);
  bal.set(STOCK, value);
}

/**
 * Trial-balance balances as at asOf (signed, Dr +): asset/liability ledgers cumulative, income/expense ledgers for the FY of asOf,
 * and the profit of earlier FYs folded into the Profit & Loss A/c ledger. Earlier profit includes the change in stock up to the FY start.
 */
async function tbBalances(tx: Tx, companyId: string, asOf: string, c: Chart) {
  const fy = fyOf(asOf, c.fyMonth);
  const cum = await ledgerBalances(tx, companyId, { to: asOf });
  const fyMov = await ledgerBalances(tx, companyId, { from: fy.start, to: asOf });
  const prior = await ledgerBalances(tx, companyId, { to: addDays(fy.start, -1) });
  const isIE = (id: string) => ['income', 'expense'].includes(c.nature.get(id)!);
  const bal = new Map<string, Decimal>();
  let priorSum = ZERO();
  for (const l of c.ledgers) {
    if (isIE(l.id)) { bal.set(l.id, fyMov.get(l.id) ?? ZERO()); priorSum = priorSum.plus(prior.get(l.id) ?? ZERO()); }
    else bal.set(l.id, cum.get(l.id) ?? ZERO());
  }
  const s = await stockTotals(tx, companyId, [addDays(fy.start, -1), asOf]);
  const stock = { opening: s.opening, fyStart: s.at[0], asOf: s.at[1] };
  if (c.plId) bal.set(c.plId, bal.get(c.plId)!.plus(priorSum).minus(stock.fyStart.minus(stock.opening)));
  return { bal, fyMov, priorSum, isIE, stock };
}

const openingDiff = (c: Chart, openingStock: Decimal) => sum(c.ledgers.map((l) => parseMoney(l.opening_amount))).plus(openingStock).neg(); // Dr +

export async function trialBalance(tx: Tx, companyId: string, asOf: string) {
  const c = await chart(tx, companyId);
  const { bal, stock } = await tbBalances(tx, companyId, asOf, c);
  addStockLine(c, bal, 'Opening Stock', stock.fyStart);
  const od = openingDiff(c, stock.opening);
  const vals = [...bal.values(), od];
  return {
    rows: rows(c, c.roots, bal, (d) => splitDrCr(money(d))),
    totals: {
      dr: money(sum(vals.filter((v) => v.gt(0)))),
      cr: money(sum(vals.filter((v) => v.lt(0))).neg()),
    },
    openingDifference: splitDrCr(money(od)),
  };
}

export async function profitLoss(tx: Tx, companyId: string, from: string, to: string) {
  const c = await chart(tx, companyId);
  const mov = await ledgerBalances(tx, companyId, { from, to });
  const side = (nature: 'income' | 'expense', trading: boolean) => {
    const sign = nature === 'income' ? -1 : 1;
    const walk = (g: G, depth: number): { groupId: string; name: string; depth: number; amount: Decimal; ledgers: { ledgerId: string; name: string; amount: Decimal }[] }[] => {
      const amount = rollup(c, g, mov).times(sign);
      const ledgers = (c.own.get(g.id) ?? []).filter((l) => !(mov.get(l.id) ?? ZERO()).isZero())
        .map((l) => ({ ledgerId: l.id, name: l.name, amount: mov.get(l.id)!.times(sign) }));
      const children = (c.kids.get(g.id) ?? []).flatMap((child) => walk(child, depth + 1));
      return amount.isZero() && !ledgers.length && !children.length ? [] :
        [{ groupId: g.id, name: g.name, depth, amount, ledgers }, ...children];
    };
    const roots = c.roots.filter((g) => g.nature === nature && g.affects_gross_profit === trading);
    return { rows: roots.flatMap((g) => walk(g, 0)), total: sum(roots.map((g) => rollup(c, g, mov).times(sign))) };
  };
  const fmt = (xs: ReturnType<typeof side>['rows']) => xs.map((x) => ({
    ...x, amount: money(x.amount), ledgers: x.ledgers.map((l) => ({ ...l, amount: money(l.amount) })),
  }));
  const [ti, te, pi, pe] = [side('income', true), side('expense', true), side('income', false), side('expense', false)];
  const s = await stockTotals(tx, companyId, [addDays(from, -1), to]);
  const grossProfit = ti.total.plus(s.at[1]).minus(te.total).minus(s.at[0]);
  return {
    trading: { openingStock: money(s.at[0]), closingStock: money(s.at[1]), income: fmt(ti.rows), expense: fmt(te.rows), grossProfit: money(grossProfit) },
    pl: { income: fmt(pi.rows), expense: fmt(pe.rows) },
    netProfit: money(grossProfit.plus(pi.total).minus(pe.total)),
  };
}

export async function balanceSheet(tx: Tx, companyId: string, asOf: string) {
  const c = await chart(tx, companyId);
  const { bal, fyMov, isIE, stock } = await tbBalances(tx, companyId, asOf, c);
  addStockLine(c, bal, 'Closing Stock', stock.asOf);
  const side = (nature: 'asset' | 'liability', sign: 1 | -1) => {
    const roots = c.roots.filter((g) => g.nature === nature);
    const skip = nature === 'liability' ? c.plId : undefined;
    return {
      nodes: rows(c, roots, bal, (d) => money(d.times(sign)), skip).map(({ closing, ...r }) => ({ ...r, amount: closing, ledgers: r.ledgers.map(({ closing: a, ...l }) => ({ ...l, amount: a })) })),
      total: sum(roots.filter((g) => hasLedger(c, g, skip)).map((g) => rollup(c, g, bal, skip).times(sign))),
    };
  };
  const A = side('asset', 1), Li = side('liability', -1);
  // P&L A/c ledger's own balance (incl. earlier-FY profit) is "opening"; this FY's profit is "currentPeriod".
  const opening = c.plId ? bal.get(c.plId)!.neg() : ZERO();
  const current = sum(c.ledgers.filter((l) => isIE(l.id)).map((l) => fyMov.get(l.id) ?? ZERO())).neg().plus(stock.asOf.minus(stock.fyStart));
  const plTotal = opening.plus(current);
  const od = openingDiff(c, stock.opening);
  let assets = A.total, liabilities = Li.total;
  if (plTotal.gte(0)) liabilities = liabilities.plus(plTotal); else assets = assets.plus(plTotal.neg());
  if (od.gte(0)) assets = assets.plus(od); else liabilities = liabilities.plus(od.neg());
  if (!assets.eq(liabilities)) {
    console.error(`Balance sheet out of balance: assets ${money(assets)} vs liabilities ${money(liabilities)} (gap ${money(assets.minus(liabilities))})`);
    throw new AppError('INTERNAL', 'Something went wrong on our side. Please try again.', 500);
  }
  return {
    liabilities: Li.nodes, assets: A.nodes,
    profitAndLoss: { opening: money(opening), currentPeriod: money(current), total: money(plTotal) },
    openingDifference: { amount: money(od.abs()), side: od.gte(0) ? 'assets' : 'liabilities' },
    totals: { liabilities: money(liabilities), assets: money(assets) },
  };
}

export async function dayBook(tx: Tx, companyId: string, from: string, to: string) {
  const { rows: vs } = await sql<{ id: string; date: string; number: string; type_name: string; status: string; narration: string | null }>`
    select v.id, to_char(v.date, 'YYYY-MM-DD') as date, v.number, vt.name as type_name, v.status, v.narration
    from vouchers v join voucher_types vt on vt.id = v.voucher_type_id
    where v.company_id = ${companyId} and v.date between ${from}::date and ${to}::date
    order by v.date, v.created_at, v.id`.execute(tx);
  const lines = vs.length ? (await sql<{ voucher_id: string; name: string; amount: string }>`
    select e.voucher_id, l.name, e.amount::text as amount
    from voucher_entries e join ledgers l on l.id = e.ledger_id
    where e.voucher_id = any(${vs.map((v) => v.id)}::uuid[]) order by e.voucher_id, e.line_no`.execute(tx)).rows : [];
  const byV = new Map<string, typeof lines>();
  for (const l of lines) byV.set(l.voucher_id, [...(byV.get(l.voucher_id) ?? []), l]);
  return vs.map((v) => ({
    id: v.id, date: v.date, number: v.number, typeName: v.type_name, status: v.status, narration: v.narration,
    entries: (byV.get(v.id) ?? []).map((l) => ({ ledgerName: l.name, ...splitDrCr(l.amount) })),
  }));
}

/** Cash and bank movements, with each account's opening and running balance. Contra transfers net to zero in the total. */
export async function cashBankBook(tx: Tx, companyId: string, from: string, to: string) {
  const c = await chart(tx, companyId);
  const accounts = c.ledgers.flatMap((l) => {
    const kind = c.groupOf.get(l.group_id)?.behaves_as;
    return kind === 'cash' || kind === 'bank' ? [{ ...l, kind }] : [];
  });
  const opening = await ledgerBalances(tx, companyId, { to: addDays(from, -1) });
  const { rows: entries } = accounts.length ? await sql<{
    ledger_id: string; voucher_id: string; date: string; number: string; type_name: string;
    particulars: string; amount: string; payment_mode: string | null; instrument_no: string | null;
  }>`select e.ledger_id, e.payment_mode, e.instrument_no, v.id as voucher_id, to_char(v.date, 'YYYY-MM-DD') as date,
      v.number, vt.name as type_name,
      coalesce(nullif(e.line_narration, ''), nullif(v.narration, ''),
        (select string_agg(distinct other.name, ', ' order by other.name)
         from voucher_entries oe join ledgers other on other.id = oe.ledger_id
         where oe.voucher_id = v.id and oe.ledger_id <> e.ledger_id), '') as particulars,
      e.amount::text as amount
    from voucher_entries e join vouchers v on v.id = e.voucher_id join voucher_types vt on vt.id = v.voucher_type_id
    where v.company_id = ${companyId} and v.status = 'active' and v.date between ${from}::date and ${to}::date
      and e.ledger_id = any(${accounts.map((a) => a.id)}::uuid[])
    order by v.date, v.created_at, v.id, e.line_no`.execute(tx) : { rows: [] as {
      ledger_id: string; voucher_id: string; date: string; number: string; type_name: string; particulars: string; amount: string;
      payment_mode: string | null; instrument_no: string | null;
    }[] };
  const out = accounts.map((a) => {
    const start = opening.get(a.id) ?? ZERO();
    let running = start;
    const rows = entries.filter((e) => e.ledger_id === a.id).map((e) => {
      running = running.plus(parseMoney(e.amount));
      return { date: e.date, voucherId: e.voucher_id, number: e.number, typeName: e.type_name,
        particulars: e.particulars, ...splitDrCr(e.amount), running: money(running),
        ...(e.payment_mode ? { paymentMode: e.payment_mode } : {}), ...(e.instrument_no ? { instrumentNo: e.instrument_no } : {}) };
    });
    return { ledgerId: a.id, name: a.name, kind: a.kind, opening: money(start),
      movement: money(running.minus(start)), closing: money(running), rows };
  });
  return { accounts: out, totals: {
    opening: money(sum(out.map((a) => parseMoney(a.opening)))),
    movement: money(sum(out.map((a) => parseMoney(a.movement)))),
    closing: money(sum(out.map((a) => parseMoney(a.closing)))),
  } };
}

/** Returns null when the ledger isn't in the company. */
export async function ledgerStatement(tx: Tx, companyId: string, ledgerId: string, from: string, to: string) {
  const l = await tx.selectFrom('ledgers as l').innerJoin('groups as g', 'g.id', 'l.group_id').select('g.nature')
    .where('l.id', '=', ledgerId).where('l.company_id', '=', companyId).executeTakeFirst();
  if (!l) return null;
  // Income/expense ledgers run per FY (as in the Trial Balance): the opening is the FY-to-date movement before `from`.
  const ie = l.nature === 'income' || l.nature === 'expense';
  const fyStart = ie ? fyOf(from, (await chart(tx, companyId)).fyMonth).start : undefined;
  const opening = (await ledgerBalances(tx, companyId, { from: fyStart, to: addDays(from, -1) })).get(ledgerId) ?? ZERO();
  const { rows: es } = await sql<{ voucher_id: string; date: string; number: string; type_name: string; amount: string }>`
    select e.voucher_id, to_char(v.date, 'YYYY-MM-DD') as date, v.number, vt.name as type_name, e.amount::text as amount
    from voucher_entries e join vouchers v on v.id = e.voucher_id join voucher_types vt on vt.id = v.voucher_type_id
    where e.ledger_id = ${ledgerId} and v.status = 'active' and v.date between ${from}::date and ${to}::date
    order by v.date, v.created_at, v.id, e.line_no`.execute(tx);
  const others = new Map<string, Set<string>>();
  if (es.length) {
    const { rows } = await sql<{ voucher_id: string; name: string }>`
      select distinct e.voucher_id, l.name from voucher_entries e join ledgers l on l.id = e.ledger_id
      where e.voucher_id = any(${[...new Set(es.map((e) => e.voucher_id))]}::uuid[]) and e.ledger_id <> ${ledgerId}`.execute(tx);
    for (const r of rows) others.set(r.voucher_id, (others.get(r.voucher_id) ?? new Set()).add(r.name));
  }
  let running = opening;
  const out = es.map((e) => {
    running = running.plus(parseMoney(e.amount));
    const o = others.get(e.voucher_id);
    return {
      date: e.date, voucherId: e.voucher_id, number: e.number, typeName: e.type_name,
      particulars: o?.size === 1 ? [...o][0] : '(as per details)',
      ...splitDrCr(e.amount), running: splitDrCr(money(running)),
    };
  });
  return { opening: splitDrCr(money(opening)), rows: out, closing: splitDrCr(money(running)) };
}

/** Returns null when the group isn't in the company. */
export async function groupSummary(tx: Tx, companyId: string, groupId: string, asOf: string) {
  const c = await chart(tx, companyId);
  const g = c.groupOf.get(groupId);
  if (!g) return null;
  const { bal, stock } = await tbBalances(tx, companyId, asOf, c);
  addStockLine(c, bal, 'Closing Stock', stock.asOf);
  const fmt = (d: Decimal) => splitDrCr(money(d));
  // Same convention as the balance sheet: the P&L A/c is shown there as its own line, not inside Capital Account.
  const skip = g.nature === 'liability' ? c.plId : undefined;
  return {
    groupId, name: g.name, closing: fmt(rollup(c, g, bal, skip)),
    children: (c.kids.get(g.id) ?? []).map((k) => ({ groupId: k.id, name: k.name, closing: fmt(rollup(c, k, bal, skip)) })),
    ledgers: (c.own.get(g.id) ?? []).filter((l) => l.id !== skip).map((l) => ({ ledgerId: l.id, name: l.name, closing: fmt(bal.get(l.id) ?? ZERO()) })),
  };
}

/** Income and expense totals (side-positive) over [from, to]; netProfit of profitLoss() is income − expense + the change in stock. */
export async function incomeExpense(tx: Tx, companyId: string, from: string, to: string) {
  const c = await chart(tx, companyId);
  const mov = await ledgerBalances(tx, companyId, { from, to });
  const tot = (n: 'income' | 'expense') => sum(c.ledgers.filter((l) => c.nature.get(l.id) === n).map((l) => mov.get(l.id) ?? ZERO()));
  return { income: tot('income').neg(), expense: tot('expense') };
}
