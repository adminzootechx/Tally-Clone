import { INestApplication } from '@nestjs/common';
import { sql } from 'kysely';
import { DB } from '../src/db/database';
import { withOrgTx } from '../src/db/tx';
import { buildGstCo } from './fixtures/gst-co';
import { createApp, http } from './helpers';

let app: INestApplication;
beforeAll(async () => { app = await createApp(); });
afterAll(async () => { await app.close(); });

describe('foreign currency', () => {
  let c: Awaited<ReturnType<typeof buildGstCo>>, hotel: string, client: string, usdBank: string;
  const post = (kind: string, date: string, lines: object[]) => c.send('/vouchers', { voucherTypeId: c.type(kind), date, lines });
  const usd = (side: 'dr' | 'cr', amount: string, rate: string, extra: object = {}) => ({ currency: 'USD', [side]: amount, rate, ...extra });
  const ref = (kind: string, billName: string, amount: string) => [{ kind, billName, amount }];
  const open = async (l: string, asOf = '2027-03-31') => (await c.get(`/ledgers/${l}/open-bills?asOf=${asOf}`)) as any[];
  const closing = async (l: string, to: string) => (await c.get(`/ledgers/${l}/statement?from=2026-04-01&to=${to}`)).closing;
  const led = async (name: string) => (await c.get('/ledgers')).find((l: any) => l.name === name);

  beforeAll(async () => {
    c = await buildGstCo(app);
    hotel = await c.led('Dubai Hotel LLC', 'Sundry Creditors', { billwise: true, currency: 'USD' });
    client = await c.led('US Client', 'Sundry Debtors', { billwise: true, currency: 'USD' });
    usdBank = await c.led('EEFC USD', 'Bank Accounts', { currency: 'USD' });
  });

  it('keeps the foreign amount, rate, rate date and source, and works out rupees itself', async () => {
    const r = await post('journal', '2026-05-01', [{ ledgerId: c.L.purchases, dr: '80000.00' },
      { ledgerId: hotel, cr: '1.00', fx: usd('cr', '1000.00', '80', { rateDate: '2026-04-30', rateSource: 'RBI reference' }), bills: ref('new_ref', 'DXB-1', '1000.00') }]);
    expect(r.status).toBe(201);
    expect(r.body.data.lines[1]).toMatchObject({ cr: '80000.00', fx: { currency: 'USD', dr: '', cr: '1000.00', rate: '80.000000', rateDate: '2026-04-30', rateSource: 'RBI reference' },
      bills: [{ billName: 'DXB-1', amount: '80000.00', fxAmount: '1000.00' }] });
    expect((await open(hotel))[0]).toMatchObject({ billName: 'DXB-1', pending: { dr: '', cr: '80000.00' }, fxPending: { currency: 'USD', dr: '', cr: '1000.00' } });
  });

  it('books the realised difference when bills are settled in parts, and clears the bill in both currencies', async () => {
    const first = await post('payment', '2026-06-01', [{ ledgerId: hotel, fx: usd('dr', '400.00', '82'), bills: ref('agst_ref', 'DXB-1', '400.00') }, { ledgerId: c.L.bank, cr: '32800.00' }]);
    expect(first.status).toBe(201);
    expect(first.body.data.lines.map((l: any) => [l.ledgerName, l.dr, l.cr])).toEqual([['Dubai Hotel LLC', '32000.00', ''], ['Bank', '', '32800.00'], ['Exchange Gain or Loss', '800.00', '']]);
    expect((await open(hotel))[0]).toMatchObject({ pending: { cr: '48000.00' }, fxPending: { cr: '600.00' } });
    const over = await post('payment', '2026-06-02', [{ ledgerId: hotel, fx: usd('dr', '600.01', '82'), bills: ref('agst_ref', 'DXB-1', '600.01') }, { ledgerId: c.L.bank, cr: '49200.82' }]);
    expect(over.body.error).toMatchObject({ code: 'BILL_OVER_SETTLED', field: 'lines[0].bills[0].amount', message: 'Bill DXB-1 has only USD 600.00 pending.' });
    const last = (await post('payment', '2026-06-03', [{ ledgerId: hotel, fx: usd('dr', '600.00', '79'), bills: ref('agst_ref', 'DXB-1', '600.00') }, { ledgerId: c.L.bank, cr: '47400.00' }])).body.data;
    expect(last.lines[2]).toMatchObject({ ledgerName: 'Exchange Gain or Loss', cr: '600.00' });
    expect(await open(hotel)).toEqual([]);
    await c.all('2027-03-31');
    // Undoing the last payment reopens exactly what it settled, in both currencies.
    const rev = await c.send(`/vouchers/${last.id}/reverse`, { date: '2026-06-04' });
    expect(rev.body.data.lines[0]).toMatchObject({ cr: '48000.00', fx: { cr: '600.00', rate: '79.000000' } });
    expect((await open(hotel))[0]).toMatchObject({ pending: { cr: '48000.00' }, fxPending: { cr: '600.00' } });
  });

  it('a receipt above the bill rate is a gain', async () => {
    await post('journal', '2026-05-05', [{ ledgerId: client, fx: usd('dr', '500.00', '80'), bills: ref('new_ref', 'INV-US', '500.00') }, { ledgerId: c.L.sales, cr: '40000.00' }]);
    const r = (await post('receipt', '2026-05-20', [{ ledgerId: usdBank, fx: usd('dr', '500.00', '83') }, { ledgerId: client, fx: usd('cr', '500.00', '83'), bills: ref('agst_ref', 'INV-US', '500.00') }])).body.data;
    expect(r.lines.map((l: any) => [l.ledgerName, l.dr, l.cr])).toEqual([['EEFC USD', '41500.00', ''], ['US Client', '', '40000.00'], ['Exchange Gain or Loss', '', '1500.00']]);
  });

  it('never lets the original amount or rate be overwritten', async () => {
    const v = (await post('journal', '2026-05-06', [{ ledgerId: c.L.purchases, dr: '800.00' }, { ledgerId: hotel, fx: usd('cr', '10.00', '80'), bills: ref('new_ref', 'DXB-2', '10.00') }])).body.data;
    const put = await http(app).put(`${c.base}/vouchers/${v.id}`).set(c.auth).set('If-Match', String(v.version)).send({ voucherTypeId: v.voucherTypeId, date: v.date,
      lines: [{ ledgerId: c.L.purchases, dr: '810.00' }, { ledgerId: hotel, fx: usd('cr', '10.00', '81'), bills: ref('new_ref', 'DXB-2', '10.00') }] });
    expect(put.body.error.code).toBe('FX_VOUCHER_READONLY');
    const orgId = (await http(app).get('/api/v1/me').set(c.auth)).body.data.orgId;
    await expect(withOrgTx(app.get(DB), orgId, (tx) => sql`update voucher_entries set fx_rate = 81 where voucher_id = ${v.id} and fx_rate is not null`.execute(tx))).rejects.toThrow('FX_IMMUTABLE');
    expect((await c.send(`/vouchers/${v.id}/cancel`)).status).toBe(200);
  });

  it('refuses a wrong currency, a plain rupee line on a foreign ledger, bad rates and invoices', async () => {
    const pay = (line: object) => post('payment', '2026-06-10', [line, { ledgerId: c.L.bank, cr: '80.00' }]);
    expect((await pay({ ledgerId: hotel, dr: '80.00' })).body.error).toMatchObject({ code: 'FX_REQUIRED', field: 'lines[0].fx' });
    expect((await pay({ ledgerId: c.L.rent, fx: usd('dr', '1.00', '80') })).body.error.code).toBe('FX_NOT_ALLOWED');
    expect((await pay({ ledgerId: hotel, fx: { currency: 'EUR', dr: '1.00', rate: '80' } })).body.error.field).toBe('lines[0].fx.currency');
    for (const rate of ['0', '1.1234567', 80]) expect((await pay({ ledgerId: hotel, fx: { currency: 'USD', dr: '1.00', rate } })).body.error.field).toBe('lines[0].fx.rate');
    const inv = await c.send('/invoices', { type: 'sales', date: '2026-06-10', partyLedgerId: client, placeOfSupply: '24', gstRegistrationId: c.reg, lines: [{ ledgerId: c.L.sales, gstRate: '0', amount: '100' }] });
    expect(inv.body.error.code).toBe('FX_REQUIRED');
  });

  it("fixes a ledger's currency once it is used, and keeps openings in rupees out of it", async () => {
    const patch = (id: string, b: object) => http(app).patch(`${c.base}/ledgers/${id}`).set(c.auth).send(b);
    expect((await patch(hotel, { currency: 'EUR' })).body.error.code).toBe('CURRENCY_IN_USE');
    expect((await patch(hotel, { openingCr: '5.00' })).body.error.code).toBe('FX_OPENING');
    expect((await patch(c.L.bank, { currency: 'USD' })).body.error.code).toBe('FX_OPENING');
    expect((await http(app).put(`${c.base}/ledgers/${hotel}/opening-bills`).set(c.auth).send({ bills: [{ billName: 'O1', billDate: '2026-03-01', cr: '5.00' }] })).body.error.code).toBe('FX_OPENING');
    const fresh = await c.led('Fresh', 'Sundry Creditors', { currency: 'EUR' });
    expect((await patch(fresh, { currency: null })).body.data.currency).toBeNull();
    expect((await c.send('/ledgers', { name: 'Bad', groupId: (await led('Rent')).groupId, currency: 'USD' })).body.error.field).toBe('currency');
  });

  it('keeps every saved rate and gives the latest one for a date', async () => {
    await c.ok('/fx/rates', { currency: 'USD', date: '2026-06-28', rate: '84', source: 'Bank' });
    await c.ok('/fx/rates', { currency: 'USD', date: '2026-06-30', rate: '84.9', source: 'RBI' });
    await c.ok('/fx/rates', { currency: 'USD', date: '2026-06-30', rate: '85', source: 'RBI corrected' });
    expect((await c.get('/fx/rates?currency=USD')).length).toBe(3);
    expect(await c.get('/fx/rates/latest?currency=USD&on=2026-06-29')).toMatchObject({ rate: '84.000000', date: '2026-06-28', source: 'Bank' });
    expect(await c.get('/fx/rates/latest?currency=USD&on=2026-07-15')).toMatchObject({ rate: '85.000000', source: 'RBI corrected' });
    expect(await c.get('/fx/rates/latest?currency=EUR&on=2026-07-15')).toEqual({ rate: null });
  });

  it('revalues at a date, reverses itself the next day and leaves bills at their own rate', async () => {
    const x = await c.get('/fx/exposure?asOf=2026-06-30');
    expect(x.ledgers.map((l: any) => [l.name, l.fx, l.booked, l.value, l.difference])).toEqual([
      ['Dubai Hotel LLC', { dr: '', cr: '600.00' }, { dr: '', cr: '48000.00' }, { dr: '', cr: '51000.00' }, { dr: '', cr: '3000.00' }],
      ['EEFC USD', { dr: '500.00', cr: '' }, { dr: '41500.00', cr: '' }, { dr: '42500.00', cr: '' }, { dr: '1000.00', cr: '' }]]);
    const r = await c.send('/fx/revaluations', { date: '2026-06-30' });
    expect(r.status).toBe(201);
    expect(r.body.data.voucher.lines.find((l: any) => l.ledgerName === 'Unrealised Exchange Difference')).toMatchObject({ dr: '2000.00' });
    expect(r.body.data.reversal).toMatchObject({ date: '2026-07-01', reversalOf: { id: r.body.data.voucher.id } });
    expect(await closing(hotel, '2026-06-30')).toEqual({ dr: '', cr: '51000.00' });
    expect(await closing(hotel, '2026-07-01')).toEqual({ dr: '', cr: '48000.00' });
    expect((await open(hotel))[0]).toMatchObject({ pending: { cr: '48000.00' }, fxPending: { cr: '600.00' } });
    expect((await c.send('/fx/revaluations', { date: '2026-06-30' })).body.error.code).toBe('ALREADY_REVALUED');
    await c.all('2026-06-30'); await c.all('2027-03-31');
    // Undone newest first, after which the date can be run again.
    expect((await c.send(`/vouchers/${r.body.data.voucher.id}/cancel`)).body.error.code).toBe('VOUCHER_REVERSED');
    await c.ok(`/vouchers/${r.body.data.reversal.id}/cancel`);
    expect((await c.send('/fx/revaluations', { date: '2026-06-30' })).body.error.code).toBe('ALREADY_REVALUED');
    await c.ok(`/vouchers/${r.body.data.voucher.id}/cancel`);
    expect((await c.send('/fx/revaluations', { date: '2026-06-30' })).status).toBe(201);
  });

  it('needs a rate before it can revalue', async () => {
    const eur = await c.led('Paris DMC', 'Sundry Creditors', { billwise: true, currency: 'EUR' });
    await post('journal', '2026-08-01', [{ ledgerId: c.L.purchases, dr: '9000.00' }, { ledgerId: eur, fx: { currency: 'EUR', cr: '100.00', rate: '90' } }]);
    expect((await c.send('/fx/revaluations', { date: '2026-08-31' })).body.error).toMatchObject({ code: 'RATE_MISSING', message: 'Add a EUR rate for 31 Aug 2026 or earlier.' });
  });

  it('carries foreign lines through a draft', async () => {
    const d = (await c.send('/voucher-drafts', { voucherTypeId: c.type('journal'), date: '2026-08-02', lines: [{ ledgerId: c.L.purchases, dr: '830.00' }, { ledgerId: hotel, fx: usd('cr', '10.00', '83') }] })).body.data;
    expect(d.body.lines[1]).toMatchObject({ cr: '830.00', fx: { currency: 'USD', cr: '10.00', rate: '83' } });
  });
});
