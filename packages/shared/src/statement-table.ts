import { findHeader } from './bank';

/** A piece of text on a PDF page: left edge, distance from the top, width. */
export interface TextItem { x: number; y: number; w: number; str: string }
type Cell = { x: number; end: number; str: string };

/** Items on one line, left to right, joined where the gap is no more than a space. */
function cellsOf(items: TextItem[]): Cell[] {
  const out: Cell[] = [];
  for (const i of [...items].sort((a, b) => a.x - b.x)) {
    const last = out[out.length - 1], gap = last ? i.x - last.end : Infinity;
    if (last && gap < 5) { last.str += (gap > 1 ? ' ' : '') + i.str; last.end = Math.max(last.end, i.x + i.w); } else out.push({ x: i.x, end: i.x + i.w, str: i.str });
  }
  return out;
}
function linesOf(items: TextItem[]): Cell[][] {
  const lines: { y: number; items: TextItem[] }[] = [];
  for (const i of items.filter((x) => x.str.trim()).sort((a, b) => a.y - b.y)) {
    const l = lines[lines.length - 1];
    if (l && Math.abs(l.y - i.y) <= 3) l.items.push(i); else lines.push({ y: i.y, items: [i] });
  }
  return lines.map((l) => cellsOf(l.items));
}

/**
 * The statement table of a PDF as rows of cells, headings first; null when no line looks like statement headings.
 * A cell belongs to the heading it overlaps most, or else the nearest. A line with only text under the description is
 * the rest of the line above. Layouts vary by bank, so the caller must check the running balance before trusting this.
 */
export function tableRows(pages: TextItem[][]): string[][] | null {
  let cols: Cell[] | null = null, desc = -1;
  const rows: string[][] = [];
  for (const page of pages) for (const line of linesOf(page)) {
    const names = line.map((c) => c.str), h = findHeader([names]);
    if (h && h.map.balance >= 0) { cols = line; desc = h.map.description; if (!rows.length) rows.push(names); continue; }
    if (!cols) continue;
    const row = cols.map(() => '');
    for (const c of line) {
      let best = 0, score = -Infinity;
      cols.forEach((k, i) => {
        const over = Math.min(c.end, k.end) - Math.max(c.x, k.x); // negative is the gap between them
        if (over > score) { score = over; best = i; }
      });
      row[best] = `${row[best]} ${c.str}`.trim();
    }
    const prev = rows[rows.length - 1];
    if (desc >= 0 && rows.length > 1 && row.every((x, i) => (i === desc ? x : !x))) prev[desc] = `${prev[desc]} ${row[desc]}`.trim();
    else rows.push(row);
  }
  return cols ? rows : null;
}

/**
 * Leaves out lines a bank account already has, going by date, amount and running balance, because the same entry is worded
 * differently in a bank's PDF and CSV. Counts repeats, so a real second entry with the same figures is kept.
 */
export function newLines<T extends { date: string; amount: string; balance?: string | null }>(lines: T[], existing: { date: string; amount: string; balance: string | null }[]): T[] {
  const key = (l: { date: string; amount: string; balance?: string | null }) => `${l.date}|${l.amount}|${l.balance}`;
  const have = new Map<string, number>();
  for (const e of existing) if (e.balance != null) have.set(key(e), (have.get(key(e)) ?? 0) + 1);
  return lines.filter((l) => {
    const n = l.balance == null ? 0 : have.get(key(l)) ?? 0;
    if (n) have.set(key(l), n - 1);
    return !n;
  });
}
