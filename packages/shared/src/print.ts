import Decimal from 'decimal.js';
import { MoneyError, parseMoney, toMoneyString } from './money';

const ONES = 'Zero One Two Three Four Five Six Seven Eight Nine Ten Eleven Twelve Thirteen Fourteen Fifteen Sixteen Seventeen Eighteen Nineteen'.split(' ');
const TENS = ['', '', ...'Twenty Thirty Forty Fifty Sixty Seventy Eighty Ninety'.split(' ')];

const small = (n: number): string => (n < 20 ? ONES[n] : TENS[Math.floor(n / 10)] + (n % 10 ? ` ${ONES[n % 10]}` : ''));
/** A positive whole number in lakh and crore words. Above a crore, the count of crores is itself spelt out. */
function words(n: number): string {
  const out: string[] = [];
  const crore = Math.floor(n / 1e7);
  if (crore) out.push(`${words(crore)} Crore`);
  for (const [size, name] of [[1e5, 'Lakh'], [1e3, 'Thousand'], [100, 'Hundred']] as const) {
    const k = Math.floor(n / size) % (size === 100 ? 10 : 100);
    if (k) out.push(`${small(k)} ${name}`);
  }
  if (n % 100) out.push(small(n % 100));
  return out.join(' ');
}

/** "Rupees One Lakh Eighteen Thousand and Fifty Paise Only", for the foot of a printed invoice. */
export function amountInWords(amount: string): string {
  if (parseMoney(amount).isNegative()) throw new MoneyError('amount');
  const [rupees, paise] = toMoneyString(parseMoney(amount)).split('.').map(Number);
  if (!Number.isSafeInteger(rupees)) throw new MoneyError('amount');
  return `Rupees ${rupees ? words(rupees) : 'Zero'}${paise ? ` and ${small(paise)} Paise` : ''} Only`;
}

export interface HsnLine { hsn?: string | null; gstRate: string; taxable: string; cgst: string; sgst: string; igst: string; cess: string }
export type HsnRow = Omit<HsnLine, 'hsn'> & { hsn: string };
const SUMS = ['taxable', 'cgst', 'sgst', 'igst', 'cess'] as const;

/** Tax by HSN or SAC and rate, in the order each first appears. */
export function hsnSummary(lines: HsnLine[]): HsnRow[] {
  const rows = new Map<string, HsnRow>();
  for (const l of lines) {
    const hsn = l.hsn ?? '', gstRate = new Decimal(l.gstRate).toString(), key = `${hsn}|${gstRate}`;
    const row = rows.get(key) ?? { hsn, gstRate, taxable: '0.00', cgst: '0.00', sgst: '0.00', igst: '0.00', cess: '0.00' };
    for (const k of SUMS) row[k] = toMoneyString(parseMoney(row[k]).plus(parseMoney(l[k])));
    rows.set(key, row);
  }
  return [...rows.values()];
}
