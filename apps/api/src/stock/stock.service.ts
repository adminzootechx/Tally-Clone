import { assertLocations } from './inventory.service';
import { NegativeStockError, parseMoney, StockEvent, valueStock, Valuation } from '@bahi/shared';
import type Decimal from 'decimal.js';
import { sql, Transaction } from 'kysely';
import { AppError } from '../common/app-error';
import type { DB } from '../db/database';
import { niceDate } from '../vouchers/rules';

type Tx = Transaction<DB>;
type Dated = StockEvent & { date: string };

/** Every active stock event of the company in order: openings, then by date and entry sequence. */
// ponytail: replays the whole history per call; freeze balances at period close when a company passes ~1 lakh moves.
async function load(tx: Tx, companyId: string) {
  const items = await tx.selectFrom('items').select(['id', 'name', 'unit', 'valuation', 'opening_qty', 'opening_value', 'kind'])
    .where('company_id', '=', companyId).orderBy('name').execute();
  const { rows } = await sql<{
    voucher_id: string | null; doc_id: string | null; date: string; item_id: string; kind: string; qty: string;
    value: string | null; share: string | null; of_voucher_id: string | null; add_cost: string | null;
  }>`
    select m.voucher_id, m.stock_doc_id as doc_id, to_char(m.date, 'YYYY-MM-DD') as date, m.item_id, m.kind, m.qty::text as qty,
           m.value::text as value, m.share::text as share, m.of_voucher_id, d.add_cost::text as add_cost
    from stock_moves m left join vouchers v on v.id = m.voucher_id left join stock_docs d on d.id = m.stock_doc_id
    where m.company_id = ${companyId} and coalesce(v.status, d.status) = 'active'
    order by m.date, m.seq`.execute(tx);
  const events: Dated[] = items.filter((i) => parseQ(i.opening_qty)).map((i) => (
    { id: 'opening', type: 'in', item: i.id, qty: i.opening_qty, value: i.opening_value, date: '0000-00-00' }));
  const converts = new Map<string, Extract<Dated, { type: 'convert' }>>();
  for (const r of rows) {
    const id = (r.voucher_id ?? r.doc_id)!;
    if (r.kind === 'consume' || r.kind === 'produce') {
      let c = converts.get(id);
      if (!c) {
        c = { id, type: 'convert', consume: [], produce: [], addCost: r.add_cost!, date: r.date };
        converts.set(id, c);
        events.push(c);
      }
      if (r.kind === 'consume') c.consume.push({ item: r.item_id, qty: r.qty });
      else c.produce.push({ item: r.item_id, qty: r.qty, ...(r.share ? { share: r.share } : {}) });
    } else if (r.kind === 'in') events.push({ id, type: 'in', item: r.item_id, qty: r.qty, value: r.value!, date: r.date });
    else if (r.kind === 'out') events.push({ id, type: 'out', item: r.item_id, qty: r.qty, date: r.date });
    else if (r.kind === 'return') events.push({ id, type: 'return', item: r.item_id, qty: r.qty, date: r.date, ...(r.of_voucher_id ? { of: r.of_voucher_id } : {}) });
    else events.push({ id, type: 'cost', item: r.item_id, forQty: r.qty, value: r.value!, date: r.date });
  }
  const methods = new Map(items.map((i) => [i.id, i.valuation]));
  return { items, events, method: (id: string) => methods.get(id) ?? ('average' as const) };
}
const parseQ = (q: string) => Number(q) > 0;

export async function stockValuation(tx: Tx, companyId: string, asOf: string): Promise<{ v: Valuation; items: Awaited<ReturnType<typeof load>>['items'] }> {
  const { items, events, method } = await load(tx, companyId);
  return { items, v: valueStock(events.filter((e) => e.date <= asOf), method) };
}

/** Total stock value at each date, and the opening value entered on items. `dates` may be before the books begin. */
export async function stockTotals(tx: Tx, companyId: string, dates: string[]): Promise<{ opening: Decimal; at: Decimal[]; any: boolean }> {
  const { items, events, method } = await load(tx, companyId);
  const opening = items.reduce((a, i) => a.plus(parseMoney(i.opening_value)), parseMoney('0.00'));
  return {
    opening, any: items.some((i) => i.kind === 'goods'),
    at: dates.map((d) => parseMoney(valueStock(events.filter((e) => e.date <= d), method).total)),
  };
}

/** Replays the whole history; a document that would take any item below zero on any date is refused. */
export async function assertStock(tx: Tx, companyId: string): Promise<void> {
  const { items, events, method } = await load(tx, companyId);
  try {
    valueStock(events, method);
    await assertLocations(tx, companyId);
  } catch (e) {
    if (!(e instanceof NegativeStockError)) throw e;
    const item = items.find((i) => i.id === e.item)!;
    const at = events.find((x) => x.id === e.event)!;
    throw new AppError('NEGATIVE_STOCK', `${item.name} would be short by ${Number(e.short)} ${item.unit} on ${niceDate(at.date)}.`, 409, 'lines');
  }
}
