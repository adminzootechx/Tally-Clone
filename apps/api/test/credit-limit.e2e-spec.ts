import { INestApplication } from '@nestjs/common';
import { buildGstCo } from './fixtures/gst-co';
import { createApp, http } from './helpers';

let app: INestApplication;
beforeAll(async () => { app = await createApp(); });
afterAll(() => app.close());

describe('credit limits', () => {
  let c: Awaited<ReturnType<typeof buildGstCo>>;
  const patch = (p: string, b: object) => http(app).patch(c.base + p).set(c.auth).send(b);
  const body = (amount: string, o: object = {}) => ({ type: 'sales', date: '2026-05-10', partyLedgerId: c.L.customer, gstRegistrationId: c.reg, lines: [{ ledgerId: c.L.sales, amount, gstRate: '0' }], ...o });
  beforeAll(async () => { c = await buildGstCo(app); });

  it('is saved on a customer and on the company', async () => {
    expect((await patch(`/ledgers/${c.L.customer}`, { creditLimit: '1000' })).body.data.creditLimit).toBe('1000.00');
    expect((await c.get('/ledgers')).find((l: any) => l.id === c.L.customer).creditLimit).toBe('1000.00');
    expect((await c.get('')).creditLimitMode).toBe('warn');
  });
  it('refuses a bad limit, a limit on a supplier and an unknown mode', async () => {
    for (const creditLimit of ['-1', 'abc', 100]) expect((await patch(`/ledgers/${c.L.customer}`, { creditLimit })).body.error.field).toBe('creditLimit');
    expect((await patch(`/ledgers/${c.L.supplier}`, { creditLimit: '5' })).body.error.field).toBe('creditLimit');
    expect((await patch('', { creditLimitMode: 'off' })).body.error.field).toBe('creditLimitMode');
  });
  it('says nothing up to the limit itself', async () => {
    expect((await c.ok('/invoices', body('600'))).warnings).toEqual([]);
    expect((await c.send('/invoices/preview', body('400'))).body.data.warnings).toEqual([]);
  });
  it('warns above it, in the preview and on saving', async () => {
    const words = 'Customer MH would owe ₹1,000.01, above the credit limit of ₹1,000.00.';
    expect((await c.send('/invoices/preview', body('400.01'))).body.data.warnings).toEqual([words]);
    expect((await c.ok('/invoices', body('400.01'))).warnings).toEqual([words]);
  });
  it('blocks when the company says so, and leaves no number behind', async () => {
    await patch('', { creditLimitMode: 'block' });
    const before = (await c.get('/invoices')).length;
    const r = await c.send('/invoices', body('1'));
    expect(r.status).toBe(409);
    expect(r.body.error).toMatchObject({ code: 'CREDIT_LIMIT_EXCEEDED', field: 'partyLedgerId' });
    expect((await c.send('/invoices/preview', body('1'))).body.data.warnings[0]).toMatch(/can't be saved/);
    expect((await c.get('/invoices')).length).toBe(before);
  });
  it('counts money already received', async () => {
    await c.voucher('receipt', '2026-05-11', [{ ledgerId: c.L.bank, dr: '500.00' }, { ledgerId: c.L.customer, cr: '500.00' }]);
    expect((await c.send('/invoices', body('499.99'))).status).toBe(201); // 1,000.01 - 500 + 499.99
    expect((await c.send('/invoices', body('0.01'))).body.error.code).toBe('CREDIT_LIMIT_EXCEEDED');
  });
  it('counts later-dated invoices, so backdating cannot get round the limit', async () => {
    expect((await c.send('/invoices', body('1', { date: '2026-04-02' }))).body.error.code).toBe('CREDIT_LIMIT_EXCEEDED');
  });
  it('never blocks purchases or credit notes, and clearing the limit lifts it', async () => {
    expect((await c.send('/invoices', body('5', { type: 'credit_note' }))).status).toBe(201);
    expect((await patch(`/ledgers/${c.L.customer}`, { creditLimit: null })).body.data.creditLimit).toBeNull();
    expect((await c.ok('/invoices', body('999999'))).warnings).toEqual([]);
  });
});
