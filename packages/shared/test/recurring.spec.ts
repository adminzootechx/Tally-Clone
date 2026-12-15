import { nextDue } from '../src';

const days = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / 86400000;

describe('nextDue', () => {
  it('steps monthly on the chosen day, holding to month end when the month is short', () => {
    expect(nextDue('2026-01-31', 'monthly', 31)).toBe('2026-02-28');
    expect(nextDue('2026-02-28', 'monthly', 31)).toBe('2026-03-31');
    expect(nextDue('2028-01-30', 'monthly', 30)).toBe('2028-02-29');
    expect(nextDue('2026-04-05', 'monthly', 5)).toBe('2026-05-05');
  });
  it('steps quarterly, yearly and weekly', () => {
    expect(nextDue('2026-11-30', 'quarterly', 30)).toBe('2027-02-28');
    expect(nextDue('2027-02-28', 'yearly', 29)).toBe('2028-02-29');
    expect(nextDue('2026-12-28', 'weekly', 1)).toBe('2027-01-04');
  });
  it('for every day of two years: always later, on the anchor or the month end, and never skips a period', () => {
    for (let t = Date.parse('2026-01-01'); t < Date.parse('2028-01-01'); t += 86400000) {
      const d = new Date(t).toISOString().slice(0, 10);
      for (const anchor of [1, 15, 28, 29, 30, 31]) {
        const n = nextDue(d, 'monthly', anchor);
        expect(n > d).toBe(true);
        const day = Number(n.slice(8)), last = new Date(Date.UTC(+n.slice(0, 4), +n.slice(5, 7), 0)).getUTCDate();
        expect(day === anchor || (day === last && anchor > last)).toBe(true);
        expect(days(d, n)).toBeLessThanOrEqual(62);
      }
      expect(days(d, nextDue(d, 'weekly', 1))).toBe(7);
    }
  });
});
