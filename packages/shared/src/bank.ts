import Decimal from 'decimal.js';
import { MoneyError } from './money';

/** Splits CSV text: quotes, doubled quotes, CRLF, a byte-order mark; comma, semicolon or tab separated. */
export function parseCsv(text: string): string[][] {
  const s = text.replace(/^﻿/, '');
  const head = s.slice(0, 4000).replace(/"[^"]*"/g, '');
  const sep = [';', '\t'].reduce((a, b) => (head.split(b).length > head.split(a).length ? b : a), ',');
  const rows: string[][] = [];
  let row: string[] = [], cell = '', q = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c !== '"') cell += c;
      else if (s[i + 1] === '"') { cell += '"'; i++; } else q = false;
    } else if (c === '"') q = true;
    else if (c === sep) { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.map((r) => r.map((x) => x.trim())).filter((r) => r.some(Boolean));
}

const MON = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
/** Indian bank dates (day first): 05/04/2026, 5-4-26, 05 Apr 2026, 05-APR-26, 2026-04-05; a time after it is ignored. */
export function parseBankDate(raw: string): string | null {
  const t = raw.trim().toLowerCase().replace(/[\s,]+/g, ' ').replace(/[ t]\d{1,2}:\d{2}(:\d{2})?(\.\d+)?( ?[ap]m)?z?$/, '');
  let x: RegExpExecArray | null, d: number, m: number, y: number;
  if ((x = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(t))) [y, m, d] = [+x[1], +x[2], +x[3]];
  else if ((x = /^(\d{1,2})[-/. ](\d{1,2})[-/. ](\d{2}|\d{4})$/.exec(t))) [d, m, y] = [+x[1], +x[2], +x[3]];
  else if ((x = /^(\d{1,2})[-/. ]?([a-z]{3})[a-z]*[-/. ]?(\d{2}|\d{4})$/.exec(t))) [d, m, y] = [+x[1], MON.indexOf(x[2]) + 1, +x[3]];
  else return null;
  if (y < 100) y += 2000;
  const iso = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const dt = new Date(iso + 'T00:00:00Z');
  return m >= 1 && !isNaN(+dt) && dt.toISOString().slice(0, 10) === iso ? iso : null;
}

/** A bank figure: "1,23,456.78", "(500.00)", "-500", "500.00 Dr". Dr is money out. Blank or "-" give null. */
export function parseBankAmount(raw: string): Decimal | null {
  let t = raw.replace(/inr|rs\.|₹|,|\s/gi, '');
  if (!t || t === '-') return null;
  let neg = false;
  const s = /(dr|cr)\.?$/i.exec(t);
  if (s) { neg = s[1].toLowerCase() === 'dr'; t = t.slice(0, s.index); }
  if (/^\(.*\)$/.test(t)) { neg = !neg; t = t.slice(1, -1); }
  if (t.startsWith('-')) { neg = !neg; t = t.slice(1); } else if (t.startsWith('+')) t = t.slice(1);
  if (!/^\d{1,16}(\.\d{1,2})?$/.test(t)) throw new MoneyError();
  const d = new Decimal(t);
  return neg ? d.neg() : d;
}

/** Column positions, -1 when absent. Either debit and credit, or amount (with an optional Dr/Cr column in `sign`). */
export interface ColumnMap { date: number; description: number; ref: number; debit: number; credit: number; amount: number; sign: number; balance: number }
export function guessColumns(header: string[]): ColumnMap {
  const h = header.map((x) => x.toLowerCase());
  const find = (re: RegExp, not?: RegExp) => h.findIndex((x) => re.test(x) && !(not && not.test(x)));
  const debit = find(/withdraw|debit|\bdr\b|paid out|money out/, /credit|\bcr\b|balance/);
  const credit = find(/deposit|credit|\bcr\b|paid in|money in/, /debit|\bdr\b|balance/);
  const date = find(/date/, /value/);
  return {
    date: date >= 0 ? date : find(/date|\bdt\b/), description: find(/narration|description|particular|remark|detail/),
    ref: find(/ref|chq|cheque|instrument|utr/), debit, credit,
    amount: debit < 0 && credit < 0 ? find(/amount/, /balance/) : -1, sign: find(/^(dr ?\/ ?cr|cr ?\/ ?dr|type)$/), balance: find(/balance/),
  };
}
/** The first row in the top 40 that looks like column headings. */
export function findHeader(rows: string[][]): { row: number; map: ColumnMap } | null {
  for (let i = 0; i < Math.min(rows.length, 40); i++) {
    const m = guessColumns(rows[i]);
    if (m.date >= 0 && ((m.debit >= 0 && m.credit >= 0) || m.amount >= 0)) return { row: i, map: m };
  }
  return null;
}

export interface StatementLine { date: string; description: string; ref: string; amount: string; balance: string | null; row: number }

/** First line whose balance doesn't follow from the line before, or -1. Lines without a balance are not checked. */
export function balanceBreak(lines: { amount: string; balance?: string | null }[]): number {
  if (lines.some((l) => l.balance == null)) return -1;
  for (let i = 1; i < lines.length; i++) if (!new Decimal(lines[i - 1].balance!).plus(lines[i].amount).eq(lines[i].balance!)) return i;
  return -1;
}

/**
 * Turns CSV rows into statement lines, oldest first. Money in is positive. Rows without a date (headings, totals) are skipped,
 * and so are rows with no amount (an opening balance line). When balances are given, each must equal the one before plus
 * the line's amount; a file that only adds up read backwards is newest-first and is turned round.
 */
export function readStatement(rows: string[][], headerRow: number, map: ColumnMap): { lines: StatementLine[]; errors: string[]; reversed: boolean } {
  let lines: StatementLine[] = [];
  const errors: string[] = [];
  const cell = (r: string[], i: number) => (i >= 0 ? (r[i] ?? '').trim() : '');
  for (let i = headerRow + 1; i < rows.length; i++) {
    const r = rows[i], date = parseBankDate(cell(r, map.date));
    if (!date) continue;
    let amount: Decimal | null, balance: Decimal | null;
    try {
      if (map.amount >= 0) {
        amount = parseBankAmount(cell(r, map.amount));
        const s = cell(r, map.sign).toLowerCase();
        if (amount && /^d/.test(s)) amount = amount.abs().neg();
        else if (amount && /^c/.test(s)) amount = amount.abs();
      } else {
        const dr = parseBankAmount(cell(r, map.debit)), cr = parseBankAmount(cell(r, map.credit));
        if (dr && !dr.isZero() && cr && !cr.isZero()) { errors.push(`Row ${i + 1} has both a withdrawal and a deposit.`); continue; }
        amount = (cr ?? new Decimal(0)).abs().minus((dr ?? new Decimal(0)).abs());
      }
      balance = map.balance >= 0 ? parseBankAmount(cell(r, map.balance)) : null;
    } catch {
      errors.push(`Row ${i + 1}: a figure can't be read as an amount.`);
      continue;
    }
    if (!amount || amount.isZero()) continue;
    lines.push({ date, description: cell(r, map.description).replace(/\s+/g, ' ').slice(0, 500), ref: cell(r, map.ref).slice(0, 100), amount: amount.toFixed(2), balance: balance ? balance.toFixed(2) : null, row: i + 1 });
  }
  let reversed = false;
  const at = lines.length > 1 && lines.every((l) => l.balance !== null) ? balanceBreak(lines) : -2;
  if (at >= 0) {
    const back = [...lines].reverse();
    if (balanceBreak(back) < 0) { lines = back; reversed = true; }
    else errors.push(`Row ${lines[at].row}: the balance doesn't follow from the row before. Check that withdrawals and deposits are in the right columns.`);
  } else if (at === -2 && lines.length > 1 && lines[0].date > lines[lines.length - 1].date) { lines.reverse(); reversed = true; }
  return { lines, errors, reversed };
}

/** A key per line that stays the same when an overlapping statement is imported again; the same line twice in a day stays two lines. */
export function lineKeys(lines: { date: string; amount: string; ref?: string | null; description?: string | null; balance?: string | null }[]): string[] {
  const seen = new Map<string, number>();
  return lines.map((l) => {
    const k = [l.date, new Decimal(l.amount).toFixed(2), (l.ref ?? '').trim(), (l.description ?? '').replace(/\s+/g, ' ').trim(), l.balance == null ? '' : new Decimal(l.balance).toFixed(2)].join('|');
    const n = (seen.get(k) ?? 0) + 1;
    seen.set(k, n);
    return `${k}#${n}`;
  });
}

export interface BankLineRef { id: string; date: string; amount: string; ref?: string | null; description?: string | null }
export interface BookEntryRef { id: string; date: string; amount: string; ref?: string | null }
export interface Suggestion { lineId: string; entryId: string; byRef: boolean; days: number }

/**
 * One statement line to one book entry: same amount, bank date from 7 days before to 45 after the book date.
 * A matching cheque or reference number wins, then the nearest date. Where two pairs are equally good, neither is suggested.
 */
export function suggestMatches(lines: BankLineRef[], entries: BookEntryRef[]): Suggestion[] {
  const strip = (s: string) => s.replace(/^0+/, '');
  const refOk = (l: BankLineRef, e: BookEntryRef) => {
    const r = strip((e.ref ?? '').trim().toLowerCase());
    if (r.length < 3) return false;
    return strip((l.ref ?? '').trim().toLowerCase()) === r || `${l.ref ?? ''} ${l.description ?? ''}`.toLowerCase().includes(r);
  };
  const pairs: { l: string; e: string; score: number; byRef: boolean; days: number }[] = [];
  for (const l of lines) {
    const amt = new Decimal(l.amount);
    for (const e of entries) {
      const days = (Date.parse(l.date) - Date.parse(e.date)) / 86400000;
      if (days < -7 || days > 45 || !amt.eq(e.amount)) continue;
      const byRef = refOk(l, e);
      pairs.push({ l: l.id, e: e.id, byRef, days, score: (byRef ? 0 : 1000) + Math.abs(days) });
    }
  }
  pairs.sort((a, b) => a.score - b.score);
  const usedL = new Set<string>(), usedE = new Set<string>(), out: Suggestion[] = [];
  for (const p of pairs) {
    if (usedL.has(p.l) || usedE.has(p.e)) continue;
    const tie = pairs.some((q) => q !== p && q.score === p.score && (q.l === p.l || q.e === p.e) && !usedL.has(q.l) && !usedE.has(q.e));
    usedL.add(p.l); usedE.add(p.e);
    if (!tie) out.push({ lineId: p.l, entryId: p.e, byRef: p.byRef, days: p.days });
  }
  return out;
}
