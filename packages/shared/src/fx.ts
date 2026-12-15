import Decimal from 'decimal.js';
import { parseMoney, toMoneyString } from './money';

/** Rupees for one unit of the currency: above zero, up to six decimals. */
export function parseRate(s: string): Decimal {
  if (typeof s !== 'string' || !/^\d{1,12}(\.\d{1,6})?$/.test(s) || new Decimal(s).isZero()) throw new Error('Enter a rate like 83.25.');
  return new Decimal(s);
}

/** A foreign amount in rupees at a rate. Keeps the sign. */
export const fxValue = (fx: string, rate: string): string => toMoneyString(parseMoney(fx).times(parseRate(rate)));

/**
 * Settling part or all of a foreign bill. All amounts positive. `carried` is what leaves the bill, at the rate the bill is
 * carried at; settling all that is pending takes all of the base, so no paise stay behind. `difference` is value less
 * carried: the realised exchange difference.
 */
export function settleFx(pending: { fx: string; base: string }, fx: string, rate: string): { carried: string; value: string; difference: string } {
  const pf = parseMoney(pending.fx), pb = parseMoney(pending.base), f = parseMoney(fx);
  const carried = f.gte(pf) ? pb : pb.times(f).div(pf).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  const value = fxValue(fx, rate);
  return { carried: toMoneyString(carried), value, difference: toMoneyString(parseMoney(value).minus(carried)) };
}
