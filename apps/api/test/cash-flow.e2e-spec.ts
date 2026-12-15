import { INestApplication } from '@nestjs/common';
import { buildGstCo } from './fixtures/gst-co';
import { createApp, http } from './helpers';

let app: INestApplication;
beforeAll(async () => { app = await createApp(); });
afterAll(async () => { await app.close(); });

describe('cash flow statement', () => {
  let c: Awaited<ReturnType<typeof buildGstCo>>;
  const flow = (q = 'from=2026-07-01&to=2026-07-31') => c.get(`/reports/cash-flow?${q}`);
  const sec = (r: any, k: string) => r.sections.find((s: any) => s.key === k);

  beforeAll(async () => {
    c = await buildGstCo(app);
    const laptop = await c.led('Laptop', 'Fixed Assets');
    const loan = await c.led('HDFC Term Loan', 'Secured Loans');
    const cash = (await c.get('/ledgers')).find((l: any) => l.name === 'Cash').id;
    await c.voucher('receipt', '2026-07-02', [{ ledgerId: c.L.bank, dr: '1000.00' }, { ledgerId: c.L.local, cr: '1000.00' }]);
    await c.voucher('payment', '2026-07-03', [{ ledgerId: c.L.rent, dr: '300.00' }, { ledgerId: c.L.bank, cr: '300.00' }]);
    await c.voucher('payment', '2026-07-04', [{ ledgerId: laptop, dr: '50000.00' }, { ledgerId: c.L.bank, cr: '50000.00' }]);
    await c.voucher('receipt', '2026-07-05', [{ ledgerId: c.L.bank, dr: '20000.00' }, { ledgerId: loan, cr: '20000.00' }]);
    await c.voucher('contra', '2026-07-06', [{ ledgerId: cash, dr: '100.00' }, { ledgerId: c.L.bank, cr: '100.00' }]);
    // Never touches cash: not in the statement.
    await c.voucher('journal', '2026-07-07', [{ ledgerId: c.L.rent, dr: '10.00' }, { ledgerId: c.L.supplier, cr: '10.00' }]);
    // Before the period: part of the opening.
    await c.voucher('payment', '2026-06-30', [{ ledgerId: c.L.rent, dr: '700.00' }, { ledgerId: c.L.bank, cr: '700.00' }]);
  });

  it('splits the movement into operating, investing and financing and ties to the bank book', async () => {
    const r = await flow();
    expect(r.opening).toEqual({ dr: '499300.00', cr: '' });
    expect(sec(r, 'operating')).toMatchObject({ name: 'Operating', inflow: '1000.00', outflow: '300.00', net: { dr: '700.00', cr: '' } });
    expect(sec(r, 'operating').rows.map((x: any) => [x.name, x.inflow, x.outflow])).toEqual([['Customer GJ', '1000.00', ''], ['Rent', '', '300.00']]);
    expect(sec(r, 'investing')).toMatchObject({ inflow: '', outflow: '50000.00', net: { dr: '', cr: '50000.00' } });
    expect(sec(r, 'investing').rows[0]).toMatchObject({ name: 'Laptop', groupName: 'Fixed Assets' });
    expect(sec(r, 'financing')).toMatchObject({ inflow: '20000.00', net: { dr: '20000.00', cr: '' } });
    expect(r.net).toEqual({ dr: '', cr: '29300.00' });
    expect(r.closing).toEqual({ dr: '470000.00', cr: '' });
    const book = await c.get('/reports/cash-bank-book?from=2026-07-01&to=2026-07-31');
    expect(book.totals.closing).toEqual('470000.00');
  });

  it('follows a group set to investing, and its subgroups', async () => {
    const groups = await c.get('/groups');
    const parent = (await c.ok('/groups', { name: 'Vehicles', parentId: groups.find((g: any) => g.name === 'Current Assets').id })).id;
    expect((await http(app).patch(`${c.base}/groups/${parent}`).set(c.auth).send({ cashFlow: 'investing' })).body.data.cashFlow).toBe('investing');
    const sub = (await c.ok('/groups', { name: 'Two-wheelers', parentId: parent })).id;
    const bike = (await c.ok('/ledgers', { name: 'Delivery bike', groupId: sub })).id;
    await c.voucher('payment', '2026-08-01', [{ ledgerId: bike, dr: '90000.00' }, { ledgerId: c.L.bank, cr: '90000.00' }]);
    const r = await flow('from=2026-08-01&to=2026-08-31');
    expect(sec(r, 'investing').rows.map((x: any) => x.name)).toEqual(['Delivery bike']);
    expect((await http(app).patch(`${c.base}/groups/${parent}`).set(c.auth).send({ cashFlow: 'sideways' })).body.error.field).toBe('cashFlow');
  });

  it('refuses a bad range', async () => {
    expect((await http(app).get(`${c.base}/reports/cash-flow?from=2026-08-01&to=2026-07-01`).set(c.auth)).body.error.code).toBe('INVALID_RANGE');
  });
});
