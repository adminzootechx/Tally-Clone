import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { buildGstCo } from './fixtures/gst-co';
import { createApp, http } from './helpers';

let app: INestApplication;
beforeAll(async () => { app = await createApp(); });
afterAll(async () => { await app.close(); });

type Co = Awaited<ReturnType<typeof buildGstCo>>;

describe('reversing a posted voucher', () => {
  let c: Co;
  const reverse = (id: string, b: object, key = randomUUID()) => c.send(`/vouchers/${id}/reverse`, b, key);
  const lock = (d: string | null) => http(app).patch(c.base).set(c.auth).send({ lockedUntil: d });
  const bill = async (party: string, name: string) =>
    ((await c.get(`/ledgers/${party}/open-bills?asOf=2027-03-31`)) as any[]).find((b) => b.billName === name)?.pending ?? null;
  const balance = async (ledger: string) => (await c.get(`/ledgers/${ledger}/statement?from=2026-04-01&to=2027-03-31`)).closing;

  beforeAll(async () => { c = await buildGstCo(app); });
  afterEach(async () => { await lock(null); });

  it('posts a mirror voucher in an open period while the original sits in a locked one', async () => {
    const rentBefore = await balance(c.L.rent);
    const pay = await c.voucher('payment', '2026-05-10', [{ ledgerId: c.L.rent, dr: '12000.00', narration: 'May rent' }, { ledgerId: c.L.bank, cr: '12000.00', instrumentNo: 'UTR1' }]);
    expect((await lock('2026-06-30')).status).toBe(200);
    const r = await reverse(pay.id, { date: '2026-07-01' });
    expect(r.status).toBe(201);
    const rev = r.body.data;
    expect(rev).toMatchObject({ voucherTypeId: pay.voucherTypeId, date: '2026-07-01', status: 'active', reversalOf: { id: pay.id, number: pay.number } });
    expect(rev.number).not.toBe(pay.number);
    expect(rev.narration).toBe(`Reversal of ${pay.number} dated 10 May 2026`);
    expect(rev.lines.map((l: any) => [l.ledgerId, l.dr, l.cr])).toEqual([[c.L.rent, '', '12000.00'], [c.L.bank, '12000.00', '']]);
    expect(rev.lines[1].instrumentNo).toBeUndefined();
    const orig = await c.get(`/vouchers/${pay.id}`);
    expect(orig).toMatchObject({ status: 'active', version: pay.version, reversedBy: { id: rev.id, number: rev.number } });
    expect(await balance(c.L.rent)).toEqual(rentBefore);
    await c.all('2027-03-31');
  });

  it('replays on the same key and refuses a second reversal', async () => {
    const pay = await c.voucher('payment', '2026-05-11', [{ ledgerId: c.L.rent, dr: '100.00' }, { ledgerId: c.L.bank, cr: '100.00' }]);
    const key = randomUUID();
    const a = await reverse(pay.id, { date: '2026-05-12' }, key);
    const b = await reverse(pay.id, { date: '2026-05-12' }, key);
    expect([a.status, b.status]).toEqual([201, 200]);
    expect(b.body.data.id).toBe(a.body.data.id);
    const again = await reverse(pay.id, { date: '2026-05-12' });
    expect(again.status).toBe(409);
    expect(again.body.error).toMatchObject({ code: 'ALREADY_REVERSED', message: `${pay.number} is already reversed by ${a.body.data.number}.` });
  });

  it('refuses a date before the original, in a locked period, or a reversal of a reversal', async () => {
    const pay = await c.voucher('payment', '2026-08-10', [{ ledgerId: c.L.rent, dr: '100.00' }, { ledgerId: c.L.bank, cr: '100.00' }]);
    expect((await reverse(pay.id, { date: '2026-08-09' })).body.error).toMatchObject({ code: 'REVERSAL_BEFORE_ORIGINAL', field: 'date' });
    await lock('2026-08-31');
    expect((await reverse(pay.id, { date: '2026-08-20' })).body.error.code).toBe('PERIOD_LOCKED');
    const rev = (await reverse(pay.id, { date: '2026-09-01' })).body.data;
    expect((await reverse(rev.id, { date: '2026-09-02' })).body.error.code).toBe('REVERSAL_OF_REVERSAL');
    expect((await reverse(randomUUID(), { date: '2026-09-02' })).status).toBe(404);
    expect((await reverse(pay.id, {})).body.error.field).toBe('date');
  });

  it('freezes the original; cancelling the reversal frees it again', async () => {
    const pay = await c.voucher('payment', '2026-09-10', [{ ledgerId: c.L.rent, dr: '100.00' }, { ledgerId: c.L.bank, cr: '100.00' }]);
    const rev = (await reverse(pay.id, { date: '2026-09-11' })).body.data;
    const put = await http(app).put(`${c.base}/vouchers/${pay.id}`).set(c.auth).set('If-Match', String(pay.version))
      .send({ voucherTypeId: pay.voucherTypeId, date: '2026-09-10', lines: [{ ledgerId: c.L.rent, dr: '90.00' }, { ledgerId: c.L.bank, cr: '90.00' }] });
    expect(put.body.error).toMatchObject({ code: 'VOUCHER_REVERSED', message: `${pay.number} is reversed by ${rev.number}. Cancel ${rev.number} first.` });
    expect((await c.send(`/vouchers/${pay.id}/cancel`)).body.error.code).toBe('VOUCHER_REVERSED');
    expect((await c.send(`/vouchers/${rev.id}/cancel`)).status).toBe(200);
    expect((await c.get(`/vouchers/${pay.id}`)).reversedBy).toBeUndefined();
    expect((await reverse(pay.id, { date: '2026-09-12' })).status).toBe(201);
  });

  it('mirrors bills: reversing a payment reopens the bill, then the bill itself can be reversed', async () => {
    const jv = await c.voucher('journal', '2026-10-01', [{ ledgerId: c.L.rent, dr: '5000.00' }, { ledgerId: c.L.supplier, cr: '5000.00', bills: [{ kind: 'new_ref', billName: 'RENT-OCT', amount: '5000.00' }] }]);
    const pay = await c.voucher('payment', '2026-10-05', [{ ledgerId: c.L.supplier, dr: '5000.00', bills: [{ kind: 'agst_ref', billName: 'RENT-OCT', amount: '5000.00' }] }, { ledgerId: c.L.bank, cr: '5000.00' }]);
    expect(await bill(c.L.supplier, 'RENT-OCT')).toBeNull();
    // The bill is settled: reversing what raised it would leave a payment against nothing.
    expect((await reverse(jv.id, { date: '2026-10-06' })).body.error.code).toBe('HAS_DEPENDENTS');
    const rev = (await reverse(pay.id, { date: '2026-10-06' })).body.data;
    expect(rev.lines[0].bills).toEqual([{ kind: 'agst_ref', billName: 'RENT-OCT', dueDate: null, amount: '5000.00' }]);
    expect(await bill(c.L.supplier, 'RENT-OCT')).toEqual({ dr: '', cr: '5000.00' });
    expect((await reverse(jv.id, { date: '2026-10-07' })).status).toBe(201);
    expect(await bill(c.L.supplier, 'RENT-OCT')).toBeNull();
    await c.all('2027-03-31');
  });

  it('sends invoices to a credit or debit note', async () => {
    const inv = (await c.send('/invoices', { type: 'sales', date: '2026-10-10', partyLedgerId: c.L.customer, gstRegistrationId: c.reg, lines: [{ ledgerId: c.L.sales, gstRate: '18', amount: '100' }] })).body.data;
    const r = await reverse(inv.id, { date: '2026-10-11' });
    expect(r.status).toBe(409);
    expect(r.body.error).toMatchObject({ code: 'INVOICE_USE_NOTE', message: 'Correct an invoice with a credit note or debit note.' });
  });
});

describe('a company that corrects only by reversal', () => {
  let c: Co;
  beforeAll(async () => { c = await buildGstCo(app); });

  it('refuses alter and cancel, still reverses, and shows the setting', async () => {
    const pay = await c.voucher('payment', '2026-05-10', [{ ledgerId: c.L.rent, dr: '100.00' }, { ledgerId: c.L.bank, cr: '100.00' }]);
    const set = await http(app).patch(c.base).set(c.auth).send({ voucherCorrection: 'reverse_only' });
    expect(set.body.data.voucherCorrection).toBe('reverse_only');
    expect((await http(app).patch(c.base).set(c.auth).send({ voucherCorrection: 'nope' })).body.error.field).toBe('voucherCorrection');
    const put = await http(app).put(`${c.base}/vouchers/${pay.id}`).set(c.auth).set('If-Match', String(pay.version))
      .send({ voucherTypeId: pay.voucherTypeId, date: '2026-05-10', lines: [{ ledgerId: c.L.rent, dr: '90.00' }, { ledgerId: c.L.bank, cr: '90.00' }] });
    expect(put.body.error).toMatchObject({ code: 'CORRECT_BY_REVERSAL', message: 'This company corrects posted entries by reversal, or by a credit or debit note.' });
    expect((await c.send(`/vouchers/${pay.id}/cancel`)).body.error.code).toBe('CORRECT_BY_REVERSAL');
    expect((await c.send(`/vouchers/${pay.id}/reverse`, { date: '2026-05-11' })).status).toBe(201);
    const inv = (await c.send('/invoices', { type: 'sales', date: '2026-05-12', partyLedgerId: c.L.customer, gstRegistrationId: c.reg, lines: [{ ledgerId: c.L.sales, gstRate: '18', amount: '100' }] })).body.data;
    const fix = await c.send('/invoices', { type: 'sales', date: '2026-05-12', partyLedgerId: c.L.customer, gstRegistrationId: c.reg, replacesVoucherId: inv.id, lines: [{ ledgerId: c.L.sales, gstRate: '18', amount: '90' }] });
    expect(fix.body.error.code).toBe('CORRECT_BY_REVERSAL');
  });
});
