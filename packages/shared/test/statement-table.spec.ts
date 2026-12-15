import { findHeader, newLines, readStatement, tableRows, TextItem } from '../src';

/** Places words the way a bank PDF does: text from the left, figures from the right. */
const at = (x: number, y: number, str: string, right = false): TextItem => ({ x: right ? x - str.length * 5 : x, y, w: str.length * 5, str });
const head = (y: number) => [at(40, y, 'Date'), at(100, y, 'Narration'), at(300, y, 'Chq/Ref No'), at(430, y, 'Withdrawal', true), at(500, y, 'Deposit', true), at(580, y, 'Balance', true)];

describe('tableRows', () => {
  it('rebuilds rows by position: wrapped text, blank columns, and headings repeated on page two', () => {
    const pages = [
      [at(40, 20, 'Statement of account'), ...head(100), at(40, 120, '01/05/2026'), at(100, 120, 'UPI/RENT'), at(430, 120, '1,000.00', true), at(580, 120, '9,000.00', true),
        at(100, 131, 'MAY SHOP 4'), at(40, 150, '02/05/2026'), at(100, 150, 'NEFT ACME'), at(300, 150, 'N123'), at(500, 150, '500.00', true), at(580, 150, '9,500.00', true)],
      [...head(60), at(40, 80, '03/05/2026'), at(100, 80, 'CHARGES'), at(430, 80, '11.80', true), at(580, 80, '9,488.20', true)],
    ];
    const rows = tableRows(pages)!, h = findHeader(rows)!;
    const r = readStatement(rows, h.row, h.map);
    expect(r.errors).toEqual([]);
    expect(r.lines.map((l) => [l.date, l.description, l.ref, l.amount, l.balance])).toEqual([
      ['2026-05-01', 'UPI/RENT MAY SHOP 4', '', '-1000.00', '9000.00'], ['2026-05-02', 'NEFT ACME', 'N123', '500.00', '9500.00'], ['2026-05-03', 'CHARGES', '', '-11.80', '9488.20'],
    ]);
  });
  it('gives nothing when there is no statement table', () => expect(tableRows([[at(40, 20, 'Dear customer')]])).toBeNull());
});

describe('newLines', () => {
  const l = (amount: string, balance: string | null, description = 'x') => ({ date: '2026-05-01', amount, balance, description });
  it('drops what is already there even when another format words it differently', () =>
    expect(newLines([l('-5.00', '95.00', 'UPI RENT'), l('7.00', '102.00')], [{ date: '2026-05-01', amount: '-5.00', balance: '95.00' }])).toEqual([l('7.00', '102.00')]));
  it('keeps a genuine repeat of the same amount and balance on one day', () =>
    expect(newLines([l('5.00', '105.00'), l('-5.00', '100.00'), l('5.00', '105.00')], [{ date: '2026-05-01', amount: '5.00', balance: '105.00' }])).toHaveLength(2));
  it('cannot judge lines without a balance, so keeps them', () => expect(newLines([l('5.00', null)], [{ date: '2026-05-01', amount: '5.00', balance: null }])).toHaveLength(1));
});
