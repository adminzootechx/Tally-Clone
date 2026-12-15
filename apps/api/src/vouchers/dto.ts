import { fxValue, MoneyError, parseMoney, parseRate, splitDrCr, toMoneyString } from '@bahi/shared';
import { AppError } from '../common/app-error';
import { isoDate, UUID } from '../common/validate';

export type BillKind = 'new_ref' | 'agst_ref' | 'advance' | 'on_account';
/** On a foreign line, bill amounts are sent in the foreign currency; posting turns them into rupees plus fxAmount. */
export type BillIn = { kind: BillKind; billName?: string; dueDate?: string; amount: string; fxAmount?: string };
/** The original amount of a line on a foreign-currency ledger. The line's rupees are worked out from it. */
export type Fx = { currency: string; dr?: string; cr?: string; rate: string; rateDate: string; rateSource: string };
/** A share of the line for one cost centre; positive, like a bill amount. */
export type CostIn = { centreId: string; amount: string };
export const PAYMENT_MODES = ['cash', 'cheque', 'dd', 'upi', 'neft', 'rtgs', 'imps', 'bank_transfer', 'card', 'gateway'] as const;
export type PaymentMode = (typeof PAYMENT_MODES)[number];
export type CostOut = CostIn & { centreName: string; categoryId: string };
export type LineIn = {
  ledgerId: string; dr?: string; cr?: string; narration?: string;
  instrumentNo?: string; instrumentDate?: string; paymentMode?: PaymentMode; bills?: BillIn[]; costs?: CostIn[]; fx?: Fx;
};
export type VoucherInput = {
  voucherTypeId: string; date: string; number?: string; narration?: string; partyLedgerId?: string; lines: LineIn[];
};
export type BillOut = { kind: BillKind; billName: string; dueDate: string | null; amount: string; fxAmount?: string };
export type LineOut = Omit<LineIn, 'bills' | 'costs' | 'dr' | 'cr'> & { ledgerName: string; dr: string; cr: string; bills: BillOut[]; costs: CostOut[] };
export type VoucherOut = Omit<VoucherInput, 'lines' | 'number'> & {
  id: string; number: string; fy: string; status: 'active' | 'cancelled'; version: number;
  source: 'ui' | 'api'; warnings: string[]; totals: { dr: string; cr: string }; lines: LineOut[];
  reversalOf?: { id: string; number: string }; reversedBy?: { id: string; number: string };
};

/** A line after validation: signed Decimal-string amount (Dr +, Cr -). */
export type ParsedLine = LineIn & { signed: string };

/** Signed foreign amount of a line (Dr +, Cr -). */
export const fxSigned = (fx: Fx): string => fx.dr || '-' + fx.cr;

const bad = (msg: string, field?: string) => new AppError('BAD_REQUEST', msg, 400, field);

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

function parseFx(x: any, date: string, f: string): Fx {
  if (typeof x.currency !== 'string' || !/^[A-Z]{3}$/.test(x.currency) || x.currency === 'INR') throw bad('Enter a currency code like USD.', `${f}.currency`);
  const amount = (v: unknown, k: string) => money(() => {
    if (v === undefined || v === null || v === '') return undefined;
    const d = parseMoney(v as string);
    if (d.lte(0)) throw new MoneyError();
    return toMoneyString(d);
  }, `${f}.${k}`);
  const dr = amount(x.dr, 'dr'), cr = amount(x.cr, 'cr');
  if (!dr === !cr) throw new AppError('INVALID_AMOUNT', new MoneyError().message, 400, `${f}.${dr ? 'dr' : 'cr'}`);
  try { parseRate(x.rate); } catch (e) { throw bad((e as Error).message, `${f}.rate`); }
  return {
    currency: x.currency, ...(dr ? { dr } : { cr }), rate: x.rate,
    rateDate: x.rateDate == null || x.rateDate === '' ? date : isoDate(x.rateDate, `${f}.rateDate`),
    rateSource: text(x.rateSource, `${f}.rateSource`, 100)?.trim() || 'Entered by hand',
  };
}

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
    const fx = l.fx === undefined || l.fx === null ? undefined : parseFx(l.fx, date, `${f}.fx`);
    // With a foreign amount, rupees are always worked out here, never taken from the client.
    const own = fx ? splitDrCr(fxValue(fxSigned(fx), fx.rate)) : { dr: side(l.dr, 'dr'), cr: side(l.cr, 'cr') };
    const dr = own.dr || undefined, cr = own.cr || undefined;
    if (!dr === !cr || Number(dr ?? cr) === 0) throw new AppError('INVALID_AMOUNT', new MoneyError().message, 400, `${f}.${dr ? 'dr' : 'cr'}`);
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
    if (l.costs !== undefined && !Array.isArray(l.costs)) throw bad('costs must be a list.', `${f}.costs`);
    if ((l.costs ?? []).length > 100) throw bad('A line can be split across at most 100 cost centres.', `${f}.costs`);
    const costs = (l.costs ?? []).map((x: any, m: number): CostIn => {
      const cf = `${f}.costs[${m}]`;
      if (typeof x?.centreId !== 'string' || !UUID.test(x.centreId)) {
        throw new AppError('COST_CENTRE_NOT_FOUND', 'Cost centre not found.', 404, `${cf}.centreId`);
      }
      const amount = money(() => {
        const a = parseMoney(x.amount);
        if (a.lte(0)) throw new MoneyError();
        return toMoneyString(a);
      }, `${cf}.amount`);
      return { centreId: x.centreId, amount };
    });
    if (l.paymentMode != null && l.paymentMode !== '' && !PAYMENT_MODES.includes(l.paymentMode)) {
      throw bad(`Choose a payment mode: ${PAYMENT_MODES.join(', ')}.`, `${f}.paymentMode`);
    }
    return {
      paymentMode: l.paymentMode || undefined,
      ...(fx ? { fx } : {}),
      ledgerId: l.ledgerId, dr, cr, signed, bills, costs, narration: text(l.narration, `${f}.narration`),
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
