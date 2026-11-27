import { INestApplication } from '@nestjs/common';
import { buildGstCo } from './fixtures/gst-co';
import { createApp, http } from './helpers';

let app: INestApplication;
beforeAll(async () => { app = await createApp(); });
afterAll(() => app.close());

type Co = Awaited<ReturnType<typeof buildGstCo>>;
const put = (c: Co, ledger: string, bills: object[]) => http(app).put(`${c.base}/ledgers/${ledger}/opening-bills`).set(c.auth).send({ bills });
const alter = async (c: Co, id: string, type: string, date: string, lines: object[]) => {
  const v = await c.get(`/vouchers/${id}`);
  return http(app).put(`${c.base}/vouchers/${id}`).set(c.auth).set('If-Match', String(v.version)).send({ voucherTypeId: c.type(type), date, lines });
};

describe('bills outstanding before the books began', () => {
  let c: Co, party: string, receipt: string;
  const open = async (asOf = '2026-06-30') => (await c.get(`/ledgers/${party}/open-bills?asOf=${asOf}`)) as any[];
  const take = (bill: string, amount: string) => [{ ledgerId: c.L.bank, dr: amount }, { ledgerId: party, cr: amount, bills: [{ kind: 'agst_ref', billName: bill, amount }] }];
  beforeAll(async () => {
    c = await buildGstCo(app);
    party = await c.led('Old Customer', 'Sundry Debtors', { billwise: true, openingDr: '1000.00' });
    await c.led('Old Capital', 'Capital Account', { openingCr: '1000.00' });
  });

  it('are saved on the ledger and returned', async () => {
    const r = await put(c, party, [
      { billName: 'INV-9', billDate: '2026-01-15', dueDate: '2026-02-14', dr: '600.00' },
      { billName: 'INV-12', billDate: '2026-03-20', dr: '300.00' },
    ]);
    expect(r.status).toBe(200);
    expect(r.body.data).toMatchObject({ opening: { dr: '1000.00', cr: '' }, notInBills: { dr: '100.00', cr: '' } });
    expect((await c.get(`/ledgers/${party}/opening-bills`)).bills).toEqual([
      { billName: 'INV-9', billDate: '2026-01-15', dueDate: '2026-02-14', dr: '600.00', cr: '' },
      { billName: 'INV-12', billDate: '2026-03-20', dueDate: null, dr: '300.00', cr: '' },
    ]);
  });

  it('show as outstanding and age from their own due dates', async () => {
    expect(await open('2026-04-01')).toMatchObject([
      { billName: 'INV-9', billDate: '2026-01-15', dueDate: '2026-02-14', pending: { dr: '600.00', cr: '' }, overdueDays: 46 },
      { billName: 'INV-12', pending: { dr: '300.00', cr: '' }, overdueDays: 0 },
    ]);
    const o = await c.get('/reports/outstanding?side=receivable&asOf=2026-04-01');
    const mine = o.parties.find((p: any) => p.ledgerId === party);
    expect(mine.bills).toHaveLength(2);
    // The part of the opening balance not broken into bills stays unallocated.
    expect(o.buckets).toMatchObject({ d31_90: '600.00', notDue: '300.00', unallocated: '100.00' });
    expect(o.total).toBe('1000.00');
    await c.all('2026-04-01');
  });

  it('can be settled by a receipt, but not for more than is pending', async () => {
    expect((await c.send('/vouchers', { voucherTypeId: c.type('receipt'), date: '2026-05-01', lines: take('INV-9', '600.01') })).body.error.code).toBe('BILL_OVER_SETTLED');
    receipt = (await c.voucher('receipt', '2026-05-01', take('INV-9', '400.00'))).id;
    expect((await open()).find((b) => b.billName === 'INV-9').pending).toEqual({ dr: '200.00', cr: '' });
    await c.all('2026-06-30');
  });

  it("can't be removed or cut below what is already settled", async () => {
    for (const bills of [[], [{ billName: 'INV-9', billDate: '2026-01-15', dr: '399.99' }], [{ billName: 'INV-9', billDate: '2026-01-15', cr: '600.00' }]]) {
      const r = await put(c, party, bills);
      expect(r.status).toBe(409);
      expect(r.body.error.code).toBe('HAS_DEPENDENTS');
    }
    expect((await put(c, party, [{ billName: 'INV-9', billDate: '2026-01-15', dr: '400.00' }])).status).toBe(200);
    expect((await open()).map((b) => b.billName)).toEqual([]);
  });

  it('lets the open-bills list leave out the voucher being edited', async () => {
    const without = await c.get(`/ledgers/${party}/open-bills?asOf=2026-06-30&excludeVoucherId=${receipt}`);
    expect(without.find((b: any) => b.billName === 'INV-9').pending).toEqual({ dr: '400.00', cr: '' });
  });

  it('refuses bad input', async () => {
    const one = { billName: 'X', billDate: '2026-01-01', dr: '1.00' };
    const code = async (ledger: string, bills: any) => (await put(c, ledger, bills)).body.error;
    expect((await code(party, [one, { ...one, billName: ' x ' }])).field).toBe('bills[1].billName');
    expect((await code(party, [{ ...one, billName: '' }])).field).toBe('bills[0].billName');
    expect((await code(party, [{ ...one, billDate: '2026-04-02' }])).field).toBe('bills[0].billDate');
    expect((await code(party, [{ ...one, dueDate: '2025-12-31' }])).field).toBe('bills[0].dueDate');
    expect((await code(party, [{ ...one, cr: '1.00' }])).code).toBe('INVALID_AMOUNT');
    expect((await code(party, [{ ...one, dr: '-1.00' }])).code).toBe('INVALID_AMOUNT');
    expect((await code(c.L.sales, [one])).code).toBe('BILLS_NOT_ALLOWED');
    const other = await buildGstCo(app);
    expect((await http(app).put(`${other.base}/ledgers/${party}/opening-bills`).set(other.auth).send({ bills: [] })).status).toBe(404);
  });

  it('keeps the ledger bill-wise and undeletable while it has them', async () => {
    const fresh = await c.led('Fresh', 'Sundry Debtors', { billwise: true });
    expect((await put(c, fresh, [{ billName: 'A', billDate: '2026-01-01', dr: '5.00' }])).status).toBe(200);
    expect((await http(app).patch(`${c.base}/ledgers/${fresh}`).set(c.auth).send({ billwise: false })).body.error.code).toBe('LEDGER_HAS_OPENING_BILLS');
    expect((await http(app).delete(`${c.base}/ledgers/${fresh}`).set(c.auth)).body.error.code).toBe('LEDGER_IN_USE');
    expect((await put(c, fresh, [])).status).toBe(200);
    expect((await http(app).delete(`${c.base}/ledgers/${fresh}`).set(c.auth)).status).toBe(200);
  });

  it("can't change once a period is locked", async () => {
    await http(app).patch(c.base).set(c.auth).send({ lockedUntil: '2026-04-30' });
    expect((await put(c, party, [{ billName: 'INV-9', billDate: '2026-01-15', dr: '500.00' }])).body.error.code).toBe('PERIOD_LOCKED');
  });
});

describe('editing a voucher cannot strand a settlement', () => {
  let c: Co, party: string, raised: string;
  const raise = (amount: string, bill = 'J-1') => [{ ledgerId: party, dr: amount, bills: [{ kind: 'new_ref', billName: bill, amount }] }, { ledgerId: c.L.sales, cr: amount }];
  beforeAll(async () => {
    c = await buildGstCo(app);
    party = await c.led('Journal Customer', 'Sundry Debtors', { billwise: true });
    raised = (await c.voucher('journal', '2026-05-01', raise('500.00'))).id;
    await c.voucher('receipt', '2026-05-02', [{ ledgerId: c.L.bank, dr: '300.00' }, { ledgerId: party, cr: '300.00', bills: [{ kind: 'agst_ref', billName: 'J-1', amount: '300.00' }] }]);
  });

  it('refuses renaming the bill, dropping it or cutting it below the receipt', async () => {
    for (const lines of [raise('500.00', 'J-2'), raise('299.99'), [{ ledgerId: c.L.rent, dr: '500.00' }, { ledgerId: c.L.sales, cr: '500.00' }]]) {
      const r = await alter(c, raised, 'journal', '2026-05-01', lines);
      expect(r.status).toBe(409);
      expect(r.body.error.code).toBe('HAS_DEPENDENTS');
    }
    expect((await c.get(`/vouchers/${raised}`)).totals.dr).toBe('500.00');
  });
  it('allows a change that still covers the receipt', async () => {
    expect((await alter(c, raised, 'journal', '2026-05-01', raise('300.00'))).status).toBe(200);
    await c.all('2026-05-31');
  });
  it('protects an advance that has been adjusted, on cancel too', async () => {
    const adv = (await c.voucher('receipt', '2026-05-03', [{ ledgerId: c.L.bank, dr: '100.00' }, { ledgerId: party, cr: '100.00', bills: [{ kind: 'advance', billName: 'ADV-1', amount: '100.00' }] }])).id;
    await c.voucher('journal', '2026-05-04', [{ ledgerId: party, dr: '60.00', bills: [{ kind: 'agst_ref', billName: 'ADV-1', amount: '60.00' }] }, { ledgerId: c.L.sales, cr: '60.00' }]);
    const r = await http(app).post(`${c.base}/vouchers/${adv}/cancel`).set(c.auth);
    expect(r.body.error.code).toBe('HAS_DEPENDENTS');
    expect((await c.get(`/vouchers/${adv}`)).status).toBe('active');
  });
});
