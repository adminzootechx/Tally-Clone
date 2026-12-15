import { INestApplication } from '@nestjs/common';
import { buildGstCo } from './fixtures/gst-co';
import { createApp } from './helpers';

let app: INestApplication;
beforeAll(async () => { app = await createApp(); });
afterAll(async () => { await app.close(); });

describe('how money moved on a bank line', () => {
  let c: Awaited<ReturnType<typeof buildGstCo>>;
  beforeAll(async () => { c = await buildGstCo(app); });
  const receipt = (bank: object, date = '2026-06-01') => c.send('/vouchers', {
    voucherTypeId: c.type('receipt'), date, lines: [{ ledgerId: c.L.bank, dr: '1000.00', ...bank }, { ledgerId: c.L.local, cr: '1000.00' }],
  });

  it('stores the mode with its reference and shows it back, also in the bank book', async () => {
    const r = await receipt({ paymentMode: 'upi', instrumentNo: 'UPI/4567' });
    expect(r.status).toBe(201);
    expect(r.body.data.lines[0]).toMatchObject({ paymentMode: 'upi', instrumentNo: 'UPI/4567' });
    expect(r.body.data.lines[1].paymentMode).toBeUndefined();
    const book = await c.get(`/reports/cash-bank-book?from=2026-06-01&to=2026-06-01`);
    const row = book.accounts.find((a: any) => a.ledgerId === c.L.bank).rows.find((x: any) => x.voucherId === r.body.data.id);
    expect(row).toMatchObject({ paymentMode: 'upi', instrumentNo: 'UPI/4567' });
  });

  it('accepts every listed mode', async () => {
    for (const m of ['cash', 'cheque', 'dd', 'upi', 'neft', 'rtgs', 'imps', 'bank_transfer', 'card', 'gateway']) {
      const r = await receipt({ paymentMode: m, instrumentNo: 'REF1' });
      expect([m, r.status]).toEqual([m, 201]);
    }
  });

  it('refuses an unknown mode, a mode on a line that is not bank or cash, and a cheque without its number', async () => {
    expect((await receipt({ paymentMode: 'barter' })).body.error).toMatchObject({ code: 'BAD_REQUEST', field: 'lines[0].paymentMode' });
    const off = await c.send('/vouchers', { voucherTypeId: c.type('receipt'), date: '2026-06-01', lines: [{ ledgerId: c.L.bank, dr: '5.00' }, { ledgerId: c.L.local, cr: '5.00', paymentMode: 'upi' }] });
    expect(off.body.error).toMatchObject({ code: 'PAYMENT_MODE_NOT_ALLOWED', field: 'lines[1].paymentMode' });
    expect((await receipt({ paymentMode: 'cheque' })).body.error).toMatchObject({ code: 'CHEQUE_NUMBER_REQUIRED', field: 'lines[0].instrumentNo' });
  });

  it('a reversal keeps the mode', async () => {
    const v = (await receipt({ paymentMode: 'neft', instrumentNo: 'UTR9' })).body.data;
    const rev = (await c.send(`/vouchers/${v.id}/reverse`, { date: '2026-06-02' })).body.data;
    expect(rev.lines[0]).toMatchObject({ paymentMode: 'neft', cr: '1000.00' });
  });
});
