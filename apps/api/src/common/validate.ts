import { todayIST } from '@bahi/shared';
import { AppError } from './app-error';

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Strict YYYY-MM-DD (a real calendar date). */
export const isoDate = (v: unknown, field: string): string => {
  const d = typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(v + 'T00:00:00Z') : null;
  if (!d || isNaN(+d) || d.toISOString().slice(0, 10) !== v) {
    throw new AppError('INVALID_DATE', 'Enter a valid date (YYYY-MM-DD).', 400, field);
  }
  return v as string;
};

/** `asOf` query param: today (IST) when absent. */
export const asOfOf = (v: unknown): string => (v === undefined ? todayIST() : isoDate(v, 'asOf'));

export const addDays = (d: string, n: number): string =>
  new Date(Date.parse(d + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);

export const str = (b: any, k: string, max = 200): string => {
  const v = b?.[k];
  if (typeof v !== 'string' || !v.trim()) throw new AppError('BAD_REQUEST', `${k} is required.`, 400, k);
  if (v.trim().length > max) throw new AppError('BAD_REQUEST', `${k} is too long.`, 400, k);
  return v.trim();
};

/** An optional text field: undefined when not sent, null when cleared. */
export const optStr = (b: any, k: string, max: number): string | null | undefined => {
  if (b?.[k] === undefined) return undefined;
  return b[k] === null || b[k] === '' ? null : str(b, k, max);
};

export const emailOf = (b: any): string => {
  const e = str(b, 'email', 254).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) throw new AppError('INVALID_EMAIL', 'Enter a valid email address.', 400, 'email');
  return e;
};

export const isUnique = (e: any) => e?.code === '23505';
