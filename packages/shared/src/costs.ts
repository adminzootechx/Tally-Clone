import Decimal from 'decimal.js';
import { parseMoney, toMoneyString } from './money';

/**
 * Tally's rule: in each cost category a line uses, its allocations add up to the whole line. Categories it doesn't use are fine.
 * Allocations are positive; the line may be signed. Returns each category that doesn't add up, with what it adds up to.
 */
export function costSplitGaps(line: string, allocs: { categoryId: string; amount: string }[]): { categoryId: string; allocated: string }[] {
  const want = parseMoney(line).abs();
  const by = new Map<string, Decimal>();
  for (const a of allocs) by.set(a.categoryId, (by.get(a.categoryId) ?? new Decimal(0)).plus(parseMoney(a.amount)));
  return [...by].filter(([, s]) => !s.eq(want)).map(([categoryId, s]) => ({ categoryId, allocated: toMoneyString(s) }));
}

/** Each centre's total: its own amount plus everything below it. Centres are a forest; own amounts are signed money strings. */
export function rollUpCentres(centres: { id: string; parentId: string | null }[], own: Record<string, string>): Record<string, string> {
  const kids = new Map<string | null, string[]>();
  for (const c of centres) kids.set(c.parentId, [...(kids.get(c.parentId) ?? []), c.id]);
  const out: Record<string, string> = {};
  const walk = (id: string): Decimal => {
    const t = (kids.get(id) ?? []).reduce((s, k) => s.plus(walk(k)), own[id] ? parseMoney(own[id]) : new Decimal(0));
    out[id] = toMoneyString(t);
    return t;
  };
  for (const c of centres) if (!c.parentId || !centres.some((p) => p.id === c.parentId)) walk(c.id);
  return out;
}
