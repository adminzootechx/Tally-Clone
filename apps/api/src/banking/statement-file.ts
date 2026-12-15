import { findHeader, parseCsv, readStatement, StatementLine, tableRows, TextItem } from '@bahi/shared';

/** Why a file was not imported, in words for the person who has to deal with it. */
export class StatementProblem extends Error {}

/** An Excel cell as text. Figures are cut to paise; whole numbers (often references) stay as they are. */
const cell = (v: unknown): string =>
  v == null ? '' : v instanceof Date ? v.toISOString().slice(0, 10) : typeof v === 'number' ? (Number.isInteger(v) ? String(v) : v.toFixed(2)) : String(v);

async function pdfRows(data: Buffer, password?: string): Promise<{ rows: string[][]; text: string }> {
  const { getDocumentProxy } = await import('unpdf');
  let pdf: Awaited<ReturnType<typeof getDocumentProxy>>;
  try { pdf = await getDocumentProxy(new Uint8Array(data), { password }); } catch (e) {
    if ((e as Error)?.name === 'PasswordException') {
      throw new StatementProblem(password ? 'The saved password does not open this PDF. Update it and check again.' : 'This PDF needs a password. Save it for this account and upload the file.');
    }
    throw new StatementProblem('This PDF could not be opened.');
  }
  if (pdf.numPages > 300) throw new StatementProblem('This PDF has more than 300 pages. Use a shorter period.');
  const pages: TextItem[][] = [];
  for (let n = 1; n <= pdf.numPages; n++) {
    const page = await pdf.getPage(n), top = page.getViewport({ scale: 1 }).height;
    const content = await page.getTextContent();
    pages.push(content.items.flatMap((i) => ('str' in i ? [{ x: i.transform[4], y: top - i.transform[5], w: i.width, str: i.str }] : [])));
  }
  const text = pages.flat().map((i) => i.str).join(' ');
  if (!text.trim()) throw new StatementProblem('This PDF is a scanned picture with no text in it. Ask the bank for CSV or Excel.');
  const rows = tableRows(pages);
  if (!rows) throw new StatementProblem('No statement table with dates, amounts and balances was found in this PDF.');
  return { rows, text };
}

/**
 * Reads a bank statement from a PDF, Excel (.xlsx) or CSV file. Throws StatementProblem rather than return lines that are
 * in doubt. A PDF has no real columns, so its running balance must add up on every line.
 */
export async function readStatementFile(data: Buffer, password?: string): Promise<{ lines: StatementLine[]; text: string }> {
  const start = data.subarray(0, 8), pdf = start.toString('latin1').startsWith('%PDF-');
  let rows: string[][], text: string;
  if (pdf) ({ rows, text } = await pdfRows(data, password));
  else if (start[0] === 0x50 && start[1] === 0x4b) {
    const { readSheet } = await import('read-excel-file/node');
    try { rows = (await readSheet(data)).map((r) => r.map(cell)); } catch { throw new StatementProblem('This Excel file could not be opened.'); }
    text = rows.flat().join(' ');
  } else if (start.equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]))) {
    throw new StatementProblem('This is an old or password-protected Excel file. Save it as .xlsx or CSV without a password and upload it.');
  } else {
    text = data.toString('utf8');
    if (/^\s*</.test(text) || text.includes('\0')) throw new StatementProblem('This file is not a CSV, Excel or PDF statement.');
    rows = parseCsv(text);
  }
  const h = findHeader(rows);
  if (!h) throw new StatementProblem('The column headings were not recognised. Import it as CSV on the Banking page, where you can choose the columns.');
  const r = readStatement(rows, h.row, h.map);
  if (r.errors.length) throw new StatementProblem(`It does not add up, so nothing was imported. ${r.errors[0]}`);
  if (!r.lines.length) throw new StatementProblem('No transactions were found in this file.');
  if (pdf && (r.lines.length < 2 || r.lines.some((l) => l.balance === null))) {
    throw new StatementProblem('This PDF has no running balance to check the figures against, so nothing was imported. Use CSV or Excel.');
  }
  return { lines: r.lines, text };
}
