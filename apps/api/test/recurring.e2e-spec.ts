import { INestApplication } from '@nestjs/common';
import { buildGstCo } from './fixtures/gst-co';
import { createApp, http } from './helpers';

let app: INestApplication;
beforeAll(async () => { app = await createApp(); });
afterAll(async () => { await app.close(); });

describe('recurring entries', () => {
  let c: Awaited<ReturnType<typeof buildGstCo>>;
  const rent = (extra: object = {}) => ({
    name: 'Office rent', frequency: 'monthly', day: 31, startDate: '2026-05-31',
    voucher: { voucherTypeId: c.type('payment'), narration: 'Office rent', lines: [{ ledgerId: c.L.rent, dr: '25000.00' }, { ledgerId: c.L.bank, cr: '25000.00' }] }, ...extra,
  });
  beforeAll(async () => { c = await buildGstCo(app); });

  it('posts each due entry on its date and moves to the next, keeping month ends', async () => {
    const r = await c.ok('/recurring', rent());
    expect(r).toMatchObject({ name: 'Office rent', frequency: 'monthly', day: 31, nextDate: '2026-05-31', active: true, lastVoucherId: null });
    expect((await c.get('/recurring?dueBy=2026-07-15')).map((x: any) => [x.name, x.nextDate, x.dueCount])).toEqual([['Office rent', '2026-05-31', 2]]);
    const one = await c.ok(`/recurring/${r.id}/post`);
    expect(one.voucher).toMatchObject({ date: '2026-05-31', narration: 'Office rent', totals: { dr: '25000.00', cr: '25000.00' } });
    expect(one.recurring).toMatchObject({ nextDate: '2026-06-30', lastVoucherId: one.voucher.id });
    expect((await c.ok(`/recurring/${r.id}/post`)).voucher.date).toBe('2026-06-30');
    expect((await c.get('/recurring?dueBy=2026-07-15'))).toEqual([]);
  });

  it('skips a period, pauses, and stops after the end date', async () => {
    const r = await c.ok('/recurring', rent({ name: 'Software', day: 1, startDate: '2026-08-01', endDate: '2026-10-31' }));
    expect((await c.ok(`/recurring/${r.id}/skip`)).nextDate).toBe('2026-09-01');
    expect((await http(app).patch(`${c.base}/recurring/${r.id}`).set(c.auth).send({ active: false })).body.data.active).toBe(false);
    expect((await c.send(`/recurring/${r.id}/post`)).body.error.code).toBe('RECURRING_PAUSED');
    await http(app).patch(`${c.base}/recurring/${r.id}`).set(c.auth).send({ active: true });
    await c.ok(`/recurring/${r.id}/post`);
    const last = await c.ok(`/recurring/${r.id}/post`);
    expect(last.recurring).toMatchObject({ nextDate: null, active: false });
    expect((await c.send(`/recurring/${r.id}/post`)).body.error.code).toBe('RECURRING_ENDED');
  });

  it('respects the period lock and leaves the schedule where it was', async () => {
    const r = await c.ok('/recurring', rent({ name: 'Internet', day: 10, startDate: '2026-04-10' }));
    await http(app).patch(c.base).set(c.auth).send({ lockedUntil: '2026-04-30' });
    expect((await c.send(`/recurring/${r.id}/post`)).body.error.code).toBe('PERIOD_LOCKED');
    expect((await c.get('/recurring?dueBy=2026-04-30')).find((x: any) => x.id === r.id).nextDate).toBe('2026-04-10');
    await http(app).patch(c.base).set(c.auth).send({ lockedUntil: null });
  });

  it('refuses a bad schedule or template, and does not post ahead of today', async () => {
    expect((await c.send('/recurring', rent({ frequency: 'daily' }))).body.error.field).toBe('frequency');
    expect((await c.send('/recurring', rent({ day: 32 }))).body.error.field).toBe('day');
    expect((await c.send('/recurring', rent({ endDate: '2026-01-01' }))).body.error.field).toBe('endDate');
    expect((await c.send('/recurring', rent({ voucher: { voucherTypeId: c.type('payment'), lines: [] } }))).body.error.code).toBe('TOO_FEW_LINES');
    const r = await c.ok('/recurring', rent({ name: 'Next year', startDate: '2099-01-31' }));
    expect((await c.send(`/recurring/${r.id}/post`)).body.error.code).toBe('NOT_DUE');
  });
});
