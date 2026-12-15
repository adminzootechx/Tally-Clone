import Decimal from 'decimal.js';
import { parseMoney, toMoneyString } from './money';

export interface Depreciable {
  cost: string; salvage: string; purchaseDate: string; method: 'slm' | 'wdv';
  /** Straight line: the useful life. */ lifeMonths: number;
  /** Written-down value: percent a year. */ ratePct: string;
}

const day = (d: string) => Date.parse(d + 'T00:00:00Z') / 86400000;
const addMonths = (d: string, n: number) => {
  const [y, m, dd] = d.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1 + n, 1)), last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}-${String(Math.min(dd, last)).padStart(2, '0')}`;
};

/** Months from the start of `from` to the end of `to`: whole months, plus the part month by its days. */
function monthsBetween(from: string, to: string): Decimal {
  const end = day(to) + 1;
  let k = Math.max(0, Math.floor((end - day(from)) / 31) - 1);
  while (day(addMonths(from, k + 1)) <= end) k++;
  const a = day(addMonths(from, k)), b = day(addMonths(from, k + 1));
  return new Decimal(k).plus(new Decimal(end - a).div(b - a));
}

/**
 * Total depreciation from purchase to the end of `date`, rounded to paise. A run posts the difference between two dates,
 * so repeated runs never drift and an asset lands exactly on cost less salvage. Time is counted in months from the
 * purchase date, a part month by its days, so a year is a year whatever February does.
 * Straight line spreads cost less salvage evenly over the life. Written-down value takes `ratePct` a year of what is
 * left, compounding by the day, and stops at salvage.
 */
export function depreciationTo(a: Depreciable, date: string): string {
  const cost = parseMoney(a.cost), base = Decimal.max(cost.minus(parseMoney(a.salvage)), 0);
  if (day(date) < day(a.purchaseDate) || base.isZero()) return '0.00';
  const months = monthsBetween(a.purchaseDate, date);
  if (a.method === 'slm') return toMoneyString(months.gte(a.lifeMonths) ? base : base.times(months).div(a.lifeMonths));
  const left = cost.times(new Decimal(1).minus(new Decimal(a.ratePct).div(100)).pow(months.div(12)));
  return toMoneyString(Decimal.min(base, cost.minus(left)));
}
