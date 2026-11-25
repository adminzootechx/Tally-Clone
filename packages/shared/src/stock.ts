import Decimal from 'decimal.js';
import { round2 } from './gst';
import { toMoneyString } from './money';

export type Method = 'average' | 'fifo';

/** Events must already be in order. `id` is unique. Quantities are positive. */
export type StockEvent =
  | { id: string; type: 'in'; item: string; qty: string; value: string }
  | { id: string; type: 'out'; item: string; qty: string }
  /** Goods coming back from a customer, valued at what the original issue cost (current average if unknown). */
  | { id: string; type: 'return'; item: string; qty: string; of?: string }
  /** Extra cost (freight, duty) on goods received earlier; the part already issued is not added. */
  | { id: string; type: 'cost'; item: string; forQty: string; value: string }
  /** Consume some items, produce others. Output value = consumed value + addCost, shared by `share` (default quantity). */
  | { id: string; type: 'convert'; consume: { item: string; qty: string }[]; produce: { item: string; qty: string; share?: string }[]; addCost: string };

export interface MoveValue {
  event: string; item: string; dir: 'in' | 'out' | 'cost'; qty: string; value: string; balanceQty: string; balanceValue: string;
}
export interface Valuation {
  items: Map<string, { qty: string; value: string; rate: string }>;
  moves: MoveValue[];
  total: string;
  /** Landed cost that could not be added because the goods were already issued. */
  unabsorbed: string;
}

export class NegativeStockError extends Error {
  readonly code = 'NEGATIVE_STOCK';
  constructor(readonly item: string, readonly event: string, readonly short: string) {
    super(`Stock would go below zero by ${short}.`);
  }
}

type Layer = { qty: Decimal; value: Decimal };
const ZERO = new Decimal(0);

/**
 * Values stock in paisa-exact steps. For every item, value in - value out = value left, always, and an item with
 * no quantity left has no value left: an issue that empties a layer takes everything that layer still holds.
 */
export function valueStock(events: StockEvent[], method: (item: string) => Method = () => 'average'): Valuation {
  const layers = new Map<string, Layer[]>();
  const lastRate = new Map<string, Decimal>();
  const issued = new Map<string, Layer>();
  const moves: MoveValue[] = [];
  let unabsorbed = ZERO;

  const of = (item: string): Layer[] => {
    let l = layers.get(item);
    if (!l) layers.set(item, l = []);
    return l;
  };
  const bal = (item: string): Layer =>
    of(item).reduce((s, l) => ({ qty: s.qty.plus(l.qty), value: s.value.plus(l.value) }), { qty: ZERO, value: ZERO });
  const record = (event: string, item: string, dir: MoveValue['dir'], qty: Decimal, value: Decimal) => {
    const b = bal(item);
    if (b.qty.gt(0)) lastRate.set(item, b.value.div(b.qty));
    moves.push({
      event, item, dir, qty: qty.toString(), value: toMoneyString(value),
      balanceQty: b.qty.toString(), balanceValue: toMoneyString(b.value),
    });
  };
  const put = (event: string, item: string, qty: Decimal, value: Decimal) => {
    const ls = of(item);
    if (method(item) === 'average' && ls.length) {
      ls[0].qty = ls[0].qty.plus(qty);
      ls[0].value = ls[0].value.plus(value);
    } else ls.push({ qty, value });
    record(event, item, 'in', qty, value);
  };
  const take = (event: string, item: string, qty: Decimal): Decimal => {
    const ls = of(item);
    const have = bal(item).qty;
    if (have.lt(qty)) throw new NegativeStockError(item, event, qty.minus(have).toString());
    let left = qty;
    let value = ZERO;
    while (left.gt(0)) {
      const l = ls[0];
      const q = Decimal.min(l.qty, left);
      const v = q.eq(l.qty) ? l.value : round2(l.value.times(q).div(l.qty));
      l.qty = l.qty.minus(q);
      l.value = l.value.minus(v);
      value = value.plus(v);
      left = left.minus(q);
      if (l.qty.isZero()) ls.shift();
    }
    const k = `${event}|${item}`;
    const p = issued.get(k) ?? { qty: ZERO, value: ZERO };
    issued.set(k, { qty: p.qty.plus(qty), value: p.value.plus(value) });
    record(event, item, 'out', qty, value);
    return value;
  };

  for (const e of events) {
    if (e.type === 'in') put(e.id, e.item, new Decimal(e.qty), new Decimal(e.value));
    else if (e.type === 'out') take(e.id, e.item, new Decimal(e.qty));
    else if (e.type === 'return') {
      const q = new Decimal(e.qty);
      const o = e.of ? issued.get(`${e.of}|${e.item}`) : undefined;
      const b = bal(e.item);
      const rate = o && o.qty.gt(0) ? o.value.div(o.qty) : b.qty.gt(0) ? b.value.div(b.qty) : lastRate.get(e.item) ?? ZERO;
      // Returning the whole issue brings back exactly its cost.
      put(e.id, e.item, q, o && o.qty.eq(q) ? o.value : round2(rate.times(q)));
    } else if (e.type === 'cost') {
      const value = new Decimal(e.value);
      const forQty = new Decimal(e.forQty);
      const b = bal(e.item);
      const keep = forQty.isZero() || b.qty.isZero() ? ZERO : round2(value.times(Decimal.min(b.qty, forQty)).div(forQty));
      if (keep.gt(0)) {
        // ponytail: FIFO spreads late cost over layers by quantity; tie it to the receipt's own layer if that matters.
        const ls = of(e.item);
        let rest = keep;
        ls.forEach((l, i) => {
          const s = i === ls.length - 1 ? rest : Decimal.min(rest, round2(keep.times(l.qty).div(b.qty)));
          l.value = l.value.plus(s);
          rest = rest.minus(s);
        });
        record(e.id, e.item, 'cost', ZERO, keep);
      }
      unabsorbed = unabsorbed.plus(value.minus(keep));
    } else {
      let cost = new Decimal(e.addCost);
      for (const c of e.consume) cost = cost.plus(take(e.id, c.item, new Decimal(c.qty)));
      const weights = e.produce.map((p) => new Decimal(p.share ?? p.qty));
      const all = weights.reduce((a, b) => a.plus(b), ZERO);
      let rest = cost;
      e.produce.forEach((p, i) => {
        const v = i === e.produce.length - 1 ? rest : Decimal.min(rest, round2(cost.times(weights[i]).div(all)));
        rest = rest.minus(v);
        put(e.id, p.item, new Decimal(p.qty), v);
      });
    }
  }

  const items: Valuation['items'] = new Map();
  let total = ZERO;
  for (const item of layers.keys()) {
    const b = bal(item);
    total = total.plus(b.value);
    items.set(item, {
      qty: b.qty.toString(), value: toMoneyString(b.value),
      rate: b.qty.gt(0) ? b.value.div(b.qty).toDecimalPlaces(6).toString() : '0',
    });
  }
  return { items, moves, total: toMoneyString(total), unabsorbed: toMoneyString(unabsorbed) };
}
