import { MoneyError, parseMoney, toMoneyString } from '@bahi/shared';
import { UUID } from '../auth/session.guard';
import { AppError } from '../common/app-error';

export type BillKind = 'new_ref' | 'agst_ref' | 'advance' | 'on_account';
export type BillIn = { kind: BillKind; billName?: string; dueDate?: string; amount: string };
export type LineIn = {
  ledgerId: string; dr?: string; cr?: string; narration?: string;
  instrumentNo?: string; instrumentDate?: string; bills?: BillIn[];
};
export type VoucherInput = {
  voucherTypeId: string; date: string; number?: string; narration?: string; partyLedgerId?: string; lines: LineIn[];
};
export type BillOut = { kind: BillKind; billName: string; dueDate: string | null; amount: string };
export type LineOut = Omit<LineIn, 'bills' | 'dr' | 'cr'> & { ledgerName: string; dr: string; cr: string; bills: BillOut[] };
export type VoucherOut = Omit<VoucherInput, 'lines' | 'number'> & {
  id: string; number: string; fy: string; status: 'active' | 'cancelled'; version: number;
  source: 'ui' | 'api'; warnings: string[]; totals: { dr: string; cr: string }; lines: LineOut[];
};

/** A line after validation: signed Decimal-string amount (Dr +, Cr -). */
export type ParsedLine = LineIn & { signed: string };

const bad = (msg: string, field?: string) => new AppError('BAD_REQUEST', msg, 400, field);

export const isoDate = (v: unknown, field: string): string => {
  const d = typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(v + 'T00:00:00Z') : null;
  if (!d || isNaN(+d) || d.toISOString().slice(0, 10) !== v) {
    throw new AppError('INVALID_DATE', 'Enter a valid date (YYYY-MM-DD).', 400, field);
  }
  return v as string;
};

const text = (v: unknown, field: string, max = 500): string | undefined => {
  if (v === undefined || v === null || v === '') return undefined;
  if (typeof v !== 'string' || v.length > max) throw bad(`${field} must be text up to ${max} characters.`, field);
  return v;
};

const money = <T>(fn: () => T, field: string): T => {
  try { return fn(); } catch (e) {
    if (e instanceof MoneyError) throw new AppError('INVALID_AMOUNT', e.message, 400, field);
    throw e;
  }
};

/** Shape-checks the body and turns each line into a signed amount. Never reads client totals. */
export function parseInput(b: any): { input: VoucherInput; lines: ParsedLine[] } {
  if (!b || typeof b !== 'object') throw bad('Send a voucher.');
  if (typeof b.voucherTypeId !== 'string' || !UUID.test(b.voucherTypeId)) {
    throw new AppError('VOUCHER_TYPE_NOT_FOUND', 'Voucher type not found.', 404, 'voucherTypeId');
  }
  const date = isoDate(b.date, 'date');
  if (!Array.isArray(b.lines)) throw bad('lines is required.', 'lines');
  if (b.lines.length > 500) throw bad('A voucher can have at most 500 lines.', 'lines');
  if (b.lines.length < 2) throw new AppError('TOO_FEW_LINES', 'A voucher needs at least two lines.', 400);
  if (b.partyLedgerId !== undefined && b.partyLedgerId !== null &&
    (typeof b.partyLedgerId !== 'string' || !UUID.test(b.partyLedgerId))) {
    throw new AppError('LEDGER_NOT_FOUND', 'Ledger not found.', 404, 'partyLedgerId');
  }
  const lines: ParsedLine[] = b.lines.map((l: any, i: number): ParsedLine => {
    const f = `lines[${i}]`;
    if (!l || typeof l !== 'object') throw bad('Each line must be an object.', f);
    if (typeof l.ledgerId !== 'string' || !UUID.test(l.ledgerId)) {
      throw new AppError('LEDGER_NOT_FOUND', 'Ledger not found.', 404, `${f}.ledgerId`);
    }
    // Each side must be strictly positive; a zero/empty side next to a positive one counts as blank.
    const side = (v: unknown, k: 'dr' | 'cr') => money(() => {
      if (v === undefined || v === null || v === '') return undefined;
      const d = parseMoney(v as string);
      if (d.isZero()) return undefined;
      if (d.lt(0)) throw new MoneyError();
      return toMoneyString(d);
    }, `${f}.${k}`);
    const dr = side(l.dr, 'dr'), cr = side(l.cr, 'cr');
    if (!dr === !cr) throw new AppError('INVALID_AMOUNT', new MoneyError().message, 400, `${f}.${dr ? 'dr' : 'cr'}`);
    const signed = dr ?? '-' + cr;
    if (l.bills !== undefined && !Array.isArray(l.bills)) throw bad('bills must be a list.', `${f}.bills`);
    const bills = (l.bills ?? []).map((x: any, m: number): BillIn => {
      const bf = `${f}.bills[${m}]`;
      if (!['new_ref', 'agst_ref', 'advance', 'on_account'].includes(x?.kind)) throw bad('Unknown bill kind.', `${bf}.kind`);
      const amount = money(() => {
        const a = parseMoney(x.amount);
        if (a.lte(0)) throw new MoneyError();
        return toMoneyString(a);
      }, `${bf}.amount`);
      return {
        kind: x.kind, amount, billName: text(x.billName, `${bf}.billName`, 100)?.trim() || undefined,
        dueDate: x.dueDate == null || x.dueDate === '' ? undefined : isoDate(x.dueDate, `${bf}.dueDate`),
      };
    });
    return {
      ledgerId: l.ledgerId, dr, cr, signed, bills, narration: text(l.narration, `${f}.narration`),
      instrumentNo: text(l.instrumentNo, `${f}.instrumentNo`, 50),
      instrumentDate: l.instrumentDate == null || l.instrumentDate === '' ? undefined : isoDate(l.instrumentDate, `${f}.instrumentDate`),
    };
  });
  return {
    lines,
    input: {
      voucherTypeId: b.voucherTypeId, date, lines, number: text(b.number, 'number', 50)?.trim() || undefined,
      narration: text(b.narration, 'narration', 1000), partyLedgerId: b.partyLedgerId || undefined,
    },
  };
}
