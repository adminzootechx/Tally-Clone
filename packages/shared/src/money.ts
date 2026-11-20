import Decimal from 'decimal.js';

Decimal.set({ rounding: Decimal.ROUND_HALF_UP, precision: 40 });

/** AppError-compatible: apps/api maps `code` to the error envelope. */
export class MoneyError extends Error {
  readonly code = 'INVALID_AMOUNT';
  readonly field?: string;
  constructor(field?: string) {
    super('Enter an amount like 1234.50.');
    this.name = 'MoneyError';
    this.field = field;
  }
}

export function parseMoney(s: string): Decimal {
  if (typeof s !== 'string' || !/^-?\d{1,16}(\.\d{1,2})?$/.test(s)) throw new MoneyError();
  return new Decimal(s);
}

export const toMoneyString = (d: Decimal): string => d.toFixed(2, Decimal.ROUND_HALF_UP);

function group(intPart: string): string {
  const last3 = intPart.slice(-3);
  const rest = intPart.slice(0, -3);
  return rest ? `${rest.replace(/\B(?=(\d{2})+$)/g, ',')},${last3}` : last3;
}

export function formatINR(d: Decimal | string, opts?: { abbr?: 'L' | 'Cr' }): string {
  const v = new Decimal(d);
  const sign = v.isNegative() && !v.isZero() ? '-' : '';
  const a = v.abs();
  if (opts?.abbr === 'L') return `${sign}₹${a.div(1e5).toFixed(1)} L`;
  if (opts?.abbr === 'Cr') return `${sign}₹${a.div(1e7).toFixed(1)} Cr`;
  const [i, f] = toMoneyString(a).split('.');
  return `${sign}₹${group(i)}.${f}`;
}

/** Signed amount (Dr +, Cr -) to {dr, cr}; the other side is "". */
export function splitDrCr(amount: string): { dr: string; cr: string } {
  const d = parseMoney(amount);
  return d.isNegative() ? { dr: '', cr: toMoneyString(d.neg()) } : { dr: toMoneyString(d), cr: '' };
}

/** Exactly one side must be filled; returns signed Decimal (Dr +, Cr -). */
export function fromDrCr(dr?: string, cr?: string): Decimal {
  if (!dr === !cr) throw new MoneyError();
  return dr ? parseMoney(dr) : parseMoney(cr!).neg();
}
