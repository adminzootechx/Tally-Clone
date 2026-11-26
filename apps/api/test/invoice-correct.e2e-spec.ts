import { INestApplication } from '@nestjs/common';
import { buildGstCo } from './fixtures/gst-co';
import { createApp, http } from './helpers';

let app: INestApplication;
beforeAll(async () => { app = await createApp(); });
afterAll(() => app.close());

type Co = Awaited<ReturnType<typeof buildGstCo>>;

describe('TDS section and payment code', () => {
  let c: Co;
  const bill = (o: object = {}) => ({ type: 'purchase', date: '2026-05-05', partyLedgerId: c.L.worker, gstRegistrationId: c.reg, supplierInvoiceNo: `T-${Math.random()}`.slice(0, 20), lines: [{ ledgerId: c.L.jobwork, amount: '10000', gstRate: '18' }], ...o });
  beforeAll(async () => { c = await buildGstCo(app); });

  it('are saved with the bill and returned', async () => {
    const r = await c.ok('/invoices', bill({ tdsRate: '2', tdsSection: ' 393(1) ', tdsCode: '1024' }));
    expect(r).toMatchObject({ tdsAmount: '200.00', tdsSection: '393(1)', tdsCode: '1024' });
    expect(await c.get(`/invoices/${r.id}`)).toMatchObject({ tdsSection: '393(1)', tdsCode: '1024' });
  });
  it('stay optional', async () => {
    expect(await c.ok('/invoices', bill({ tdsRate: '2' }))).toMatchObject({ tdsSection: null, tdsCode: null });
  });
  it('need a TDS rate, a sensible shape, and a purchase bill', async () => {
    expect((await c.send('/invoices', bill({ tdsCode: '1024' }))).body.error.field).toBe('tdsRate');
    expect((await c.send('/invoices', bill({ tdsRate: '2', tdsSection: 'x'.repeat(21) }))).body.error.field).toBe('tdsSection');
    expect((await c.send('/invoices', bill({ tdsRate: '2', tdsCode: '10 24;' }))).body.error.field).toBe('tdsCode');
    const sale = await c.ok('/invoices', { type: 'sales', date: '2026-05-05', partyLedgerId: c.L.customer, gstRegistrationId: c.reg, tdsRate: '2', tdsSection: '393(1)', lines: [{ ledgerId: c.L.sales, amount: '10', gstRate: '0' }] });
    expect(sale).toMatchObject({ tdsAmount: '0.00', tdsSection: null });
  });
});

describe('correcting an invoice', () => {
  let c: Co, item: string;
  const line = (ledgerId: string, o: object) => ({ ledgerId, gstRate: '18', ...o });
  const sale = (qty: string, o: object = {}) => ({ type: 'sales', date: '2026-05-10', partyLedgerId: c.L.customer, gstRegistrationId: c.reg, lines: [line(c.L.sales, { itemId: item, qty, rate: '200' })], ...o });
  const buy = (qty: string, o: object = {}) => ({ type: 'purchase', date: '2026-05-01', partyLedgerId: c.L.supplier, gstRegistrationId: c.reg, supplierInvoiceNo: 'S-1', lines: [line(c.L.purchases, { itemId: item, qty, rate: '100' })], ...o });
  const stock = async () => (await c.get('/reports/stock?asOf=2026-12-31')).rows.find((r: any) => r.itemId === item)?.qty;
  const status = async (id: string) => (await c.get(`/invoices/${id}`)).status;
  beforeAll(async () => { c = await buildGstCo(app); item = await c.item('Bar', 'pcs'); });

  let bought: any, sold: any;
  it('gives back exactly what was typed', async () => {
    bought = await c.ok('/invoices', buy('10'));
    sold = await c.ok('/invoices', sale('4', { roundToRupee: true, narration: 'First', dueDate: '2026-06-01', lines: [line(c.L.sales, { itemId: item, qty: '4', rate: '236', discountPct: '10', taxInclusive: true })] }));
    expect((await c.get(`/invoices/${sold.id}`)).entered).toMatchObject({ date: '2026-05-10', roundToRupee: true, narration: 'First', dueDate: '2026-06-01', lines: [{ qty: '4', rate: '236', discountPct: '10', taxInclusive: true }] });
  });
  it('corrects a purchase whose goods are already sold', async () => {
    const fixed = await c.ok('/invoices', buy('12', { replacesVoucherId: bought.id }));
    expect(fixed.replaces).toMatchObject({ number: bought.number });
    expect(fixed.number).not.toBe(bought.number);
    expect(await status(bought.id)).toBe('cancelled');
    expect(await stock()).toBe('8');
    bought = fixed;
  });
  it('leaves the old one untouched when the correction would break stock', async () => {
    const r = await c.send('/invoices', buy('3', { replacesVoucherId: bought.id }));
    expect(r.body.error.code).toBe('NEGATIVE_STOCK');
    expect(await status(bought.id)).toBe('active');
    expect(await stock()).toBe('8');
  });
  it('checks stock even when the correction drops the item altogether', async () => {
    const r = await c.send('/invoices', buy('1', { replacesVoucherId: bought.id, lines: [line(c.L.purchases, { amount: '100' })] }));
    expect(r.body.error.code).toBe('NEGATIVE_STOCK');
    expect(await status(bought.id)).toBe('active');
  });
  it('leaves the old one untouched when the new one is invalid', async () => {
    const r = await c.send('/invoices', sale('4', { replacesVoucherId: sold.id, partyLedgerId: c.L.sales }));
    expect(r.status).toBe(400);
    expect(await status(sold.id)).toBe('active');
  });
  it('refuses another kind, an unknown id, and a cancelled invoice', async () => {
    expect((await c.send('/invoices', sale('1', { replacesVoucherId: bought.id }))).body.error.field).toBe('replacesVoucherId');
    expect((await c.send('/invoices', sale('1', { replacesVoucherId: '00000000-0000-4000-8000-000000000000' }))).body.error.field).toBe('replacesVoucherId');
    const gone = (await c.get('/invoices?type=purchase')).find((i: any) => i.status === 'cancelled');
    expect((await c.send('/invoices', buy('1', { replacesVoucherId: gone.id }))).body.error.code).toBe('VOUCHER_CANCELLED');
  });
  it('refuses while a receipt settles the invoice', async () => {
    const s = await c.ok('/invoices', sale('1'));
    await c.voucher('receipt', '2026-05-12', [{ ledgerId: c.L.bank, dr: '10.00' }, { ledgerId: c.L.customer, cr: '10.00', bills: [{ kind: 'agst_ref', billName: s.billName, amount: '10.00' }] }]);
    expect((await c.send('/invoices', sale('2', { replacesVoucherId: s.id }))).body.error.code).toBe('HAS_DEPENDENTS');
    expect(await status(s.id)).toBe('active');
  });
  it('does not count the invoice being replaced against the credit limit', async () => {
    await http(app).patch(`${c.base}/ledgers/${c.L.local}`).set(c.auth).send({ creditLimit: '500' });
    await http(app).patch(c.base).set(c.auth).send({ creditLimitMode: 'block' });
    const body = (amount: string, o: object = {}) => ({ type: 'sales', date: '2026-05-10', partyLedgerId: c.L.local, gstRegistrationId: c.reg, lines: [line(c.L.sales, { amount, gstRate: '0' })], ...o });
    const s = await c.ok('/invoices', body('400'));
    expect((await c.send('/invoices/preview', body('450', { replacesVoucherId: s.id }))).body.data.warnings).toEqual([]);
    expect((await c.send('/invoices', body('450', { replacesVoucherId: s.id }))).status).toBe(201);
  });
  it('needs permission to cancel', async () => {
    const email = `d${Date.now()}@t.test`;
    expect((await c.send('/members', { name: 'Clerk', email, password: 'correct horse battery', role: 'data_entry' })).status).toBe(201);
    const token = (await http(app).post('/api/v1/auth/login').send({ email, password: 'correct horse battery' })).body.data.token;
    const r = await http(app).post(`${c.base}/invoices`).set({ Authorization: `Bearer ${token}` }).set('Idempotency-Key', '11111111-1111-4111-8111-111111111111').send(sale('4', { replacesVoucherId: sold.id }));
    expect(r.status).toBe(403);
    expect(await status(sold.id)).toBe('active');
  });
  it('records both steps in the change history, and the books stay sound', async () => {
    const log = await c.get(`/edit-log?entity=voucher&entityId=${(await c.get('/invoices?type=purchase')).find((i: any) => i.status === 'cancelled').id}`);
    expect(log.map((x: any) => x.action).sort()).toEqual(['cancel', 'create']);
    await c.all('2026-12-31');
  });
});
