import { fyOf, todayIST } from '../src';

describe('fy', () => {
  it('fyOf', () => {
    expect(fyOf('2026-11-20', 4)).toEqual({ label: '2026-27', start: '2026-04-01', end: '2027-03-31' });
    expect(fyOf('2027-02-10', 4).label).toBe('2026-27');
    expect(fyOf('2026-03-31', 4).label).toBe('2025-26');
    expect(fyOf('2026-06-01', 1)).toEqual({ label: '2026', start: '2026-01-01', end: '2026-12-31' });
  });
  it('todayIST', () => expect(todayIST()).toMatch(/^\d{4}-\d{2}-\d{2}$/));
});
