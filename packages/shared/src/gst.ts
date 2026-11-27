import Decimal from 'decimal.js';
import { MoneyError, toMoneyString } from './money';

const HALF_UP = Decimal.ROUND_HALF_UP;
export const round2 = (d: Decimal): Decimal => d.toDecimalPlaces(2, HALF_UP);
const ZERO = new Decimal(0);

/** Non-negative decimal with up to 12 integer and 6 fraction digits (quantities, rates, percentages). */
export function parseQty(s: unknown, field?: string): Decimal {
  if (typeof s !== 'string' || !/^\d{1,12}(\.\d{1,6})?$/.test(s)) throw new MoneyError(field);
  return new Decimal(s);
}
const pct = (s: unknown, field: string): Decimal => {
  const d = s === undefined || s === '' ? ZERO : parseQty(s, field);
  if (d.gt(100)) throw new MoneyError(field);
  return d;
};

/** How a sale is treated. Purchases are always 'regular' here: imports and purchases from a SEZ are not handled yet. */
export const SUPPLY_TYPES = ['regular', 'sez_wp', 'sez_wop', 'export_wp', 'export_wop', 'deemed_export'] as const;
export type SupplyType = (typeof SUPPLY_TYPES)[number];
export const isExport = (t: SupplyType) => t === 'export_wp' || t === 'export_wop';
export const isSez = (t: SupplyType) => t === 'sez_wp' || t === 'sez_wop';
export const isZeroRated = (t: SupplyType) => isExport(t) || isSez(t);

/**
 * Which taxes apply. Ordinary and deemed export sales follow location: the supplier's state against the place of supply.
 * Supplies to a SEZ or abroad are inter-state wherever they go (IGST Act s.7(5)) and zero-rated (s.16):
 * either IGST is paid, or nothing is charged under a bond or letter of undertaking.
 */
export function supplyRoute(supplierState: string | undefined | null, placeOfSupply: string | undefined | null, type: SupplyType) {
  return {
    interState: isZeroRated(type) || (!!supplierState && !!placeOfSupply && supplierState !== placeOfSupply),
    taxCharged: type !== 'sez_wop' && type !== 'export_wop',
  };
}

/** Union territories without a legislature levy UTGST in place of SGST. Delhi, Puducherry and Jammu and Kashmir levy SGST. */
const UTGST_STATES = ['04', '26', '31', '35', '38'];
export const stateTaxName = (stateCode: string | undefined | null) => (stateCode && UTGST_STATES.includes(stateCode) ? 'UTGST' : 'SGST');

export interface TaxLine { gstRate: string; taxable: string; cgst: string; sgst: string; igst: string; cess: string }
/** Tax rate by rate, lowest first. CGST and SGST are each at half the rate. */
export function taxBreakup(lines: TaxLine[], interState: boolean) {
  const keys = ['taxable', 'cgst', 'sgst', 'igst', 'cess'] as const;
  const rows = new Map<string, Record<(typeof keys)[number], Decimal>>();
  for (const l of lines) {
    const rate = new Decimal(l.gstRate).toString();
    const row = rows.get(rate) ?? Object.fromEntries(keys.map((k) => [k, ZERO])) as Record<(typeof keys)[number], Decimal>;
    for (const k of keys) row[k] = row[k].plus(l[k]);
    rows.set(rate, row);
  }
  return [...rows].sort((a, b) => Number(a[0]) - Number(b[0])).map(([gstRate, r]) => ({
    gstRate, halfRate: new Decimal(gstRate).div(2).toString(),
    taxable: toMoneyString(r.taxable), cgst: toMoneyString(r.cgst), sgst: toMoneyString(r.sgst), igst: toMoneyString(r.igst), cess: toMoneyString(r.cess),
    tax: toMoneyString((interState ? r.igst : r.cgst.plus(r.sgst)).plus(r.cess)),
  }));
}

export interface CalcLineIn {
  /** Give qty and rate, or a ready amount. */
  qty?: string; rate?: string; amount?: string;
  /** At most one kind of discount. */
  discountPct?: string; discountAmount?: string;
  gstRate: string; cessRate?: string;
  /** The rate (or amount) already contains GST and cess. */
  taxInclusive?: boolean;
}
export interface CalcLineOut {
  gross: string; discount: string; taxable: string; cgst: string; sgst: string; igst: string; cess: string; total: string;
}
export interface InvoiceCalc {
  lines: CalcLineOut[];
  totals: { taxable: string; cgst: string; sgst: string; igst: string; cess: string; tax: string; roundOff: string; grandTotal: string };
}

/**
 * The one place invoice arithmetic happens: the API posts from it and the screen previews with it.
 * Each tax is rounded half-up to the paisa on each line. CGST and SGST are always equal.
 * With reverse charge the tax is computed and reported but is not part of what the party pays.
 */
export function computeInvoice(a: {
  interState: boolean; lines: CalcLineIn[]; roundToRupee?: boolean; reverseCharge?: boolean;
  /** Zero-rated under a bond or LUT: the rate is recorded but no tax arises. */
  untaxed?: boolean;
}): InvoiceCalc {
  if (!a.lines.length) throw new MoneyError('lines');
  let sum = { taxable: ZERO, cgst: ZERO, sgst: ZERO, igst: ZERO, cess: ZERO };
  let payable = ZERO;
  const m = toMoneyString;
  const lines = a.lines.map((l, i): CalcLineOut => {
    const f = `lines[${i}]`;
    const byQty = !!l.qty && !!l.rate;
    const gross = round2(byQty ? parseQty(l.qty, `${f}.qty`).times(parseQty(l.rate, `${f}.rate`)) : parseQty(l.amount, `${f}.amount`));
    const dp = pct(l.discountPct, `${f}.discountPct`);
    const da = l.discountAmount ? round2(parseQty(l.discountAmount, `${f}.discountAmount`)) : ZERO;
    if (!dp.isZero() && !da.isZero()) throw new MoneyError(`${f}.discountAmount`);
    const discount = dp.isZero() ? da : round2(gross.times(dp).div(100));
    const net = gross.minus(discount);
    if (net.isNegative()) throw new MoneyError(`${f}.discountAmount`);
    const statedGst = pct(l.gstRate, `${f}.gstRate`);
    const statedCess = pct(l.cessRate, `${f}.cessRate`);
    const gst = a.untaxed ? ZERO : statedGst;
    const cessRate = a.untaxed ? ZERO : statedCess;
    const inclusive = !!l.taxInclusive && !a.reverseCharge && !a.untaxed;
    const taxable = inclusive ? round2(net.times(100).div(gst.plus(cessRate).plus(100))) : net;
    const half = a.interState ? ZERO : round2(taxable.times(gst).div(200));
    const igst = a.interState ? round2(taxable.times(gst).div(100)) : ZERO;
    const cess = round2(taxable.times(cessRate).div(100));
    const total = taxable.plus(half).plus(half).plus(igst).plus(cess);
    sum = {
      taxable: sum.taxable.plus(taxable), cgst: sum.cgst.plus(half), sgst: sum.sgst.plus(half),
      igst: sum.igst.plus(igst), cess: sum.cess.plus(cess),
    };
    // An inclusive line must cost the buyer exactly its price; any paisa left over goes to round-off.
    payable = payable.plus(a.reverseCharge ? taxable : inclusive ? net : total);
    return { gross: m(gross), discount: m(discount), taxable: m(taxable), cgst: m(half), sgst: m(half), igst: m(igst), cess: m(cess), total: m(total) };
  });
  const tax = sum.cgst.plus(sum.sgst).plus(sum.igst).plus(sum.cess);
  const grand = a.roundToRupee ? payable.toDecimalPlaces(0, HALF_UP) : payable;
  const roundOff = grand.minus(sum.taxable).minus(a.reverseCharge ? ZERO : tax);
  return {
    lines,
    totals: {
      taxable: m(sum.taxable), cgst: m(sum.cgst), sgst: m(sum.sgst), igst: m(sum.igst), cess: m(sum.cess),
      tax: m(tax), roundOff: m(roundOff.isZero() ? ZERO : roundOff), grandTotal: m(grand),
    },
  };
}

/** TDS in whole rupees, half-up, on the amount before GST. */
export const computeTds = (base: string, ratePct: string): string =>
  toMoneyString(parseQty(base, 'tds.base').times(pct(ratePct, 'tds.rate')).div(100).toDecimalPlaces(0, HALF_UP));

export interface Heads { igst: string; cgst: string; sgst: string; cess: string }
type HeadD = { igst: Decimal; cgst: Decimal; sgst: Decimal; cess: Decimal };
const HEADS = ['igst', 'cgst', 'sgst', 'cess'] as const;
const toD = (h: Heads): HeadD => Object.fromEntries(HEADS.map((k) => {
  const d = new Decimal(h[k]);
  if (d.isNegative() && !d.isZero()) throw new MoneyError(k);
  return [k, d];
})) as unknown as HeadD;
const toH = (d: HeadD): Heads => Object.fromEntries(HEADS.map((k) => [k, toMoneyString(d[k])])) as unknown as Heads;

export interface SetOff {
  /** used[credit][liability], for example used.cgst.igst = CGST credit that paid IGST. */
  used: {
    igst: { igst: string; cgst: string; sgst: string };
    cgst: { cgst: string; igst: string };
    sgst: { sgst: string; igst: string };
    cess: { cess: string };
  };
  /** Output tax still to be paid in cash, after credit. Reverse-charge tax is extra and always cash. */
  cash: Heads;
  creditLeft: Heads;
}

/**
 * Order of credit use (CGST Act s.49, s.49A, rule 88A): IGST credit first (IGST, then CGST and SGST) until exhausted;
 * then CGST credit on CGST, then IGST; SGST credit on SGST, then IGST, and on IGST only once CGST credit is used up.
 * CGST and SGST never pay each other. IGST credit is split so that the least cash is needed.
 */
export function gstSetOff(output: Heads, input: Heads): SetOff {
  const L = toD(output);
  const C = toD(input);
  const used: Record<keyof HeadD, Record<string, Decimal>> = {
    igst: { igst: ZERO, cgst: ZERO, sgst: ZERO }, cgst: { cgst: ZERO, igst: ZERO }, sgst: { sgst: ZERO, igst: ZERO }, cess: { cess: ZERO },
  };
  const pay = (from: keyof HeadD, to: keyof HeadD, max?: Decimal) => {
    let x = Decimal.min(C[from], L[to]);
    if (max) x = Decimal.min(x, Decimal.max(max, 0));
    C[from] = C[from].minus(x);
    L[to] = L[to].minus(x);
    used[from][to] = used[from][to].plus(x);
  };
  pay('igst', 'igst');
  // First what their own credit cannot cover, then whatever is left (IGST credit must be exhausted first).
  pay('igst', 'cgst', L.cgst.minus(C.cgst));
  pay('igst', 'sgst', L.sgst.minus(C.sgst));
  pay('igst', 'cgst');
  pay('igst', 'sgst');
  pay('cgst', 'cgst');
  pay('sgst', 'sgst');
  pay('cgst', 'igst');
  pay('sgst', 'igst');
  pay('cess', 'cess');
  const text = (o: Record<string, Decimal>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, toMoneyString(v)]));
  return {
    used: { igst: text(used.igst), cgst: text(used.cgst), sgst: text(used.sgst), cess: text(used.cess) } as unknown as SetOff['used'],
    cash: toH(L), creditLeft: toH(C),
  };
}

/** Rates in force on a date (schedules, plus the special rates for precious metals and stones). Others are allowed with a warning. */
export function standardGstRates(date: string): string[] {
  const common = ['0', '0.1', '0.25', '1.5', '3', '5', '18'];
  return date >= '2025-09-22' ? [...common, '40'] : [...common, '12', '28'];
}
