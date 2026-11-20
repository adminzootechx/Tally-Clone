import { formatINR } from '@bahi/shared';
import { AppError } from '../common/app-error';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** '2026-10-31' -> '31 Oct 2026' */
export const niceDate = (d: string) => `${Number(d.slice(8, 10))} ${MONTHS[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`;

export const inr = (v: string) => formatINR(v);

export const addDays = (d: string, days: number) =>
  new Date(Date.parse(d + 'T00:00:00Z') + days * 86400000).toISOString().slice(0, 10);

/** Dates must be inside [books_from, locked_until]'s open side. Both args are YYYY-MM-DD or null. */
export function checkDate(date: string, c: { booksFrom: string | null; lockedUntil: string | null }, newDate = true) {
  if (newDate && c.booksFrom && date < c.booksFrom) {
    throw new AppError('DATE_BEFORE_BOOKS', `Date is before the books begin on ${niceDate(c.booksFrom)}.`, 400, 'date');
  }
  if (c.lockedUntil && date <= c.lockedUntil) {
    throw new AppError('PERIOD_LOCKED',
      `Books are locked up to ${niceDate(c.lockedUntil)}. Ask an admin to unlock, or use a later date.`, 400, 'date');
  }
}

const rule = (m: string) => new AppError('VOUCHER_TYPE_RULE', m, 400);

export function checkTypeRule(baseType: string, behaves: (string | null)[]) {
  if (['sales', 'purchase', 'credit_note', 'debit_note'].includes(baseType)) {
    throw new AppError('INVOICE_MODE_NOT_AVAILABLE', 'Sales, purchase and note vouchers arrive with GST support.', 400);
  }
  const cb = behaves.map((b) => b === 'bank' || b === 'cash');
  if (baseType === 'contra' && !cb.every(Boolean)) {
    throw rule('A contra voucher can only move money between cash and bank accounts.');
  }
  if ((baseType === 'payment' || baseType === 'receipt') && !(cb.some(Boolean) && cb.some((x) => !x))) {
    throw rule('A payment or receipt needs one cash or bank line and at least one other line.');
  }
}

/** Maps trigger errors raised at COMMIT (pg P0001) to API errors; rethrows anything else. */
export function mapDbError(e: any): never {
  if (e?.code === 'P0001') {
    const m = String(e.message);
    if (m.startsWith('UNBALANCED:')) {
      throw new AppError('UNBALANCED', `Debits and credits differ by ${inr(m.slice(11))}.`, 400);
    }
    if (m === 'TOO_FEW_LINES') throw new AppError('TOO_FEW_LINES', 'A voucher needs at least two lines.', 400);
  }
  throw e;
}
