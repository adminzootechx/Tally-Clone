import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { buildGstCo, gstin } from './fixtures/gst-co';
import { createApp, http } from './helpers';

let app: INestApplication;
beforeAll(async () => { app = await createApp(); });
afterAll(() => app.close());

type Co = Awaited<ReturnType<typeof buildGstCo>>;
const line = (ledgerId: string, o: object) => ({ ledgerId, gstRate: '18', ...o });
const buy = (c: Co, itemId: string, qty: string, rate: string, o: object = {}, date = '2026-05-01') =>
  c.ok('/invoices', { type: 'purchase', date, partyLedgerId: c.L.supplier, gstRegistrationId: c.reg, lines: [line(c.L.purchases, { itemId, qty, rate })], ...o });
const sell = (c: Co, itemId: string, qty: string, rate: string, o: object = {}, date = '2026-05-10') =>
  c.send('/invoices', { type: 'sales', date, partyLedgerId: c.L.customer, gstRegistrationId: c.reg, lines: [line(c.L.sales, { itemId, qty, rate })], ...o });
const bsLine = (nodes: any[], name: string) => nodes.flatMap((n) => [n, ...n.ledgers]).find((x) => x.name === name)?.amount;

describe('worked example from the design (part 3, section 3)', () => {
  let c: Co, rm: string, fg: string, bill: any, inv: any;
  beforeAll(async () => {
    c = await buildGstCo(app);
    rm = await c.item('Raw', 'kg');
    fg = await c.item('Piece', 'pcs');
  });

  it('1 purchase: 100 kg at 1,000 with CGST and SGST', async () => {
    bill = await buy(c, rm, '100', '1000', { supplierInvoiceNo: 'S-1' });
    expect(bill).toMatchObject({ taxable: '100000.00', cgst: '9000.00', sgst: '9000.00', igst: '0.00', total: '118000.00', interState: false });
    expect(bill.entries.map((e: any) => [e.dr, e.cr])).toEqual([['', '118000.00'], ['100000.00', ''], ['9000.00', ''], ['9000.00', '']]);
  });
  it('2 freight 2,000 becomes landed cost', async () => {
    await c.voucher('payment', '2026-05-02', [{ ledgerId: c.L.freight, dr: '2000.00' }, { ledgerId: c.L.bank, cr: '2000.00' }]);
    await c.ok('/landed-costs', { date: '2026-05-02', voucherId: bill.id, amount: '2000.00' });
    expect((await c.get('/reports/stock?asOf=2026-05-02')).rows.find((r: any) => r.itemId === rm)).toMatchObject({ qty: '100', rate: '1020', value: '102000.00' });
  });
  it('3 and 4 job work: 60 kg makes 50 pieces, charge 10,000 with TDS 2%', async () => {
    const jw = await c.ok('/invoices', {
      type: 'purchase', date: '2026-05-05', partyLedgerId: c.L.worker, gstRegistrationId: c.reg, supplierInvoiceNo: 'JW-1', tdsRate: '2',
      lines: [line(c.L.jobwork, { amount: '10000', hsn: '9988' })],
    });
    expect(jw).toMatchObject({ total: '11800.00', tdsAmount: '200.00', payable: '11600.00' });
    await c.ok('/stock-journals', { date: '2026-05-05', consume: [{ itemId: rm, qty: '60' }], produce: [{ itemId: fg, qty: '50' }], addCost: '10000.00' });
    expect((await c.get('/reports/stock?asOf=2026-05-05')).rows.find((r: any) => r.itemId === fg)).toMatchObject({ qty: '50', rate: '1424', value: '71200.00' });
  });
  it('5 to 8 sale to another state, receipt, payment, GST set-off', async () => {
    const r = await sell(c, fg, '40', '2500');
    expect(r.status).toBe(201);
    inv = r.body.data;
    expect(inv).toMatchObject({ taxable: '100000.00', igst: '18000.00', cgst: '0.00', total: '118000.00', interState: true, placeOfSupply: '27' });
    await c.voucher('receipt', '2026-05-20', [{ ledgerId: c.L.bank, dr: '118000.00' }, { ledgerId: c.L.customer, cr: '118000.00', bills: [{ kind: 'agst_ref', billName: inv.billName, amount: '118000.00' }] }]);
    await c.voucher('payment', '2026-05-21', [{ ledgerId: c.L.supplier, dr: '118000.00', bills: [{ kind: 'agst_ref', billName: bill.billName, amount: '118000.00' }] }, { ledgerId: c.L.bank, cr: '118000.00' }]);
    const so = await c.ok('/gst/set-off', { date: '2026-05-31', gstRegistrationId: c.reg });
    expect(so.used.cgst.igst).toBe('9900.00');
    expect(so.used.sgst.igst).toBe('8100.00');
    expect(so.cash).toEqual({ igst: '0.00', cgst: '0.00', sgst: '0.00', cess: '0.00' });
    expect((await c.send('/gst/set-off', { date: '2026-05-31', gstRegistrationId: c.reg })).body.error.code).toBe('NOTHING_TO_SET_OFF');
  });
  it('profit is 43,040 by both routes', async () => {
    const pl = await c.get('/reports/profit-loss?from=2026-04-01&to=2027-03-31');
    expect(pl).toMatchObject({ netProfit: '43040.00', trading: { openingStock: '0.00', closingStock: '55040.00', grossProfit: '43040.00' } });
    expect((await c.get('/dashboard/pnl-trend?asOf=2026-11-25')).netProfit).toBe('43040.00');
    // Sales 1,00,000 less cost of goods sold 56,960.
    const stock = await c.get('/reports/stock?asOf=2027-03-31');
    expect(stock.total).toBe('55040.00');
  });
  it('the Balance Sheet is 5,54,840 on each side, line by line', async () => {
    const bs = await c.get('/reports/balance-sheet?asOf=2027-03-31');
    expect(bs.totals).toEqual({ assets: '554840.00', liabilities: '554840.00' });
    expect(bs.openingDifference.amount).toBe('0.00');
    expect(bs.profitAndLoss).toEqual({ opening: '0.00', currentPeriod: '43040.00', total: '43040.00' });
    expect(bsLine(bs.assets, 'Closing Stock')).toBe('55040.00');
    expect(bsLine(bs.assets, 'Bank')).toBe('498000.00');
    expect(bsLine(bs.assets, 'Stock-in-Hand')).toBe('55040.00');
    expect(bsLine(bs.liabilities, 'Job Worker')).toBe('11600.00');
    expect(bsLine(bs.liabilities, 'TDS Payable')).toBe('200.00');
    // Unused credit is an asset; it does not shrink what is owed.
    expect(bsLine(bs.assets, `Input SGST/UTGST ${c.regGstin}`)).toBe('1800.00');
    expect(bsLine(bs.assets, 'GST Input Credit')).toBe('1800.00');
    expect(bsLine(bs.liabilities, 'Duties & Taxes')).toBe('200.00');
  });
  it('next year opens with the same stock and the profit carried forward', async () => {
    const tb = await c.get('/reports/trial-balance?asOf=2027-04-01');
    expect(tb.totals.dr).toBe(tb.totals.cr);
    const at = (n: string) => tb.rows.flatMap((r: any) => r.ledgers).find((l: any) => l.name === n).closing;
    expect(at('Opening Stock')).toEqual({ dr: '55040.00', cr: '' });
    expect(at('Profit & Loss A/c')).toEqual({ dr: '', cr: '43040.00' });
    const bs = await c.get('/reports/balance-sheet?asOf=2027-04-01');
    expect(bs.profitAndLoss).toEqual({ opening: '43040.00', currentPeriod: '0.00', total: '43040.00' });
    expect(bs.totals).toEqual({ assets: '554840.00', liabilities: '554840.00' });
  });
  it('every check on Books health passes', async () => { await c.all('2026-11-25'); await c.all('2027-04-01'); });
});

describe('GST rules', () => {
  let c: Co, it1: string;
  beforeAll(async () => { c = await buildGstCo(app); it1 = await c.item('Thing', 'pcs', { openingQty: '1000', openingValue: '100000.00' }); });

  it('opening stock is an asset, and shows as a difference until capital matches it', async () => {
    const bs = await c.get('/reports/balance-sheet?asOf=2026-04-01');
    expect(bsLine(bs.assets, 'Closing Stock')).toBe('100000.00');
    expect(bs.openingDifference).toEqual({ amount: '100000.00', side: 'liabilities' });
    expect(bs.totals.assets).toBe(bs.totals.liabilities);
    expect(bs.profitAndLoss.total).toBe('0.00');
  });
  it('place of supply decides the tax; an override is honoured', async () => {
    const r = await sell(c, it1, '1', '100', { placeOfSupply: '24' });
    expect(r.body.data).toMatchObject({ cgst: '9.00', sgst: '9.00', igst: '0.00' });
    const l = await sell(c, it1, '1', '100', { partyLedgerId: c.L.local });
    expect(l.body.data).toMatchObject({ cgst: '9.00', igst: '0.00', interState: false });
  });
  it('a supplier from another state charges IGST', async () => {
    const r = await buy(c, it1, '10', '100', { partyLedgerId: c.L.farSupplier });
    expect(r).toMatchObject({ igst: '180.00', cgst: '0.00' });
  });
  it('an unregistered supplier cannot charge GST, but reverse charge works', async () => {
    const b = { type: 'purchase', date: '2026-05-01', partyLedgerId: c.L.unregistered, gstRegistrationId: c.reg };
    const no = await c.send('/invoices', { ...b, lines: [line(c.L.rent, { amount: '1000' })] });
    expect(no.body.error.code).toBe('UNREGISTERED_SUPPLIER');
    const rc = await c.ok('/invoices', { ...b, reverseCharge: true, lines: [line(c.L.rent, { amount: '1000' })] });
    expect(rc).toMatchObject({ total: '1000.00', cgst: '90.00' });
    const e = Object.fromEntries(rc.entries.map((x: any) => [x.ledgerName.split(' 24')[0], x.dr || `-${x.cr}`]));
    expect(e).toEqual({ 'Small Vendor': '-1000.00', Rent: '1000.00', 'Input CGST': '90.00', 'Input SGST/UTGST': '90.00', 'RCM Payable CGST': '-90.00', 'RCM Payable SGST/UTGST': '-90.00' });
  });
  it('a sale under reverse charge shows the tax but does not charge it', async () => {
    const r = (await sell(c, it1, '1', '1000', { reverseCharge: true })).body.data;
    expect(r).toMatchObject({ igst: '180.00', total: '1000.00' });
    expect(r.entries).toEqual([{ ledgerName: 'Customer MH', dr: '1000.00', cr: '' }, { ledgerName: 'Sales', dr: '', cr: '1000.00' }]);
  });
  it('blocked credit goes into cost and into stock value', async () => {
    const x = await c.item('Blocked', 'pcs');
    const r = await c.ok('/invoices', {
      type: 'purchase', date: '2026-05-01', partyLedgerId: c.L.supplier, gstRegistrationId: c.reg, supplierInvoiceNo: 'BL-1',
      lines: [line(c.L.purchases, { itemId: x, qty: '10', rate: '100', itcEligible: false })],
    });
    expect(r.entries).toHaveLength(2);
    expect(r.entries[1]).toMatchObject({ ledgerName: 'Purchases', dr: '1180.00' });
    expect((await c.get('/reports/stock?asOf=2026-05-01')).rows.find((y: any) => y.itemId === x).value).toBe('1180.00');
  });
  it('round-off is posted on the correct side for sales, purchases and notes', async () => {
    const mk = async (type: string, ledger: string, party: string) => (await c.ok('/invoices', {
      type, date: '2026-06-01', partyLedgerId: party, gstRegistrationId: c.reg, roundToRupee: true, lines: [line(ledger, { amount: '100.40', gstRate: '0' })],
    })).entries.find((e: any) => e.ledgerName === 'Round Off');
    expect(await mk('sales', c.L.sales, c.L.customer)).toMatchObject({ dr: '0.40', cr: '' });
    expect(await mk('purchase', c.L.rent, c.L.supplier)).toMatchObject({ dr: '', cr: '0.40' });
    expect(await mk('credit_note', c.L.sales, c.L.customer)).toMatchObject({ dr: '', cr: '0.40' });
    expect(await mk('debit_note', c.L.rent, c.L.supplier)).toMatchObject({ dr: '0.40', cr: '' });
  });
  it('tax needs a registration; ledgers must fit the document', async () => {
    const a = await c.send('/invoices', { type: 'sales', date: '2026-05-01', partyLedgerId: c.L.customer, lines: [line(c.L.sales, { amount: '10' })] });
    expect(a.body.error.code).toBe('GST_REGISTRATION_REQUIRED');
    const b = await sell(c, it1, '1', '1', { lines: [line(c.L.rent, { amount: '10' })] });
    expect(b.body.error).toMatchObject({ code: 'BAD_REQUEST', field: 'lines[0].ledgerId' });
    expect((await sell(c, it1, '1', '1', { lines: [line(c.L.sales, { amount: '-10' })] })).body.error.code).toBe('INVALID_AMOUNT');
    expect((await sell(c, it1, '1', '1', { lines: [line(c.L.sales, { amount: 10 })] })).body.error.code).toBe('INVALID_AMOUNT');
  });
  it('warns on an odd rate but allows it', async () => {
    const p = await c.send('/invoices/preview', { type: 'sales', date: '2026-05-01', partyLedgerId: c.L.customer, gstRegistrationId: c.reg, lines: [line(c.L.sales, { amount: '100', gstRate: '12' })] });
    expect(p.body.data.warnings).toEqual(['12% is not a standard GST rate on this date. Check it.']);
    expect(p.body.data.totals.igst).toBe('12.00');
  });
  it('preview matches what is saved and writes nothing', async () => {
    const b = { type: 'sales', date: '2026-05-12', partyLedgerId: c.L.customer, gstRegistrationId: c.reg, roundToRupee: true, lines: [line(c.L.sales, { itemId: it1, qty: '3', rate: '33.33', discountPct: '7.5' }), line(c.L.sales, { amount: '99.99', gstRate: '5', taxInclusive: true })] };
    const n = (await c.get('/invoices')).length;
    const p = (await c.send('/invoices/preview', b)).body.data;
    expect((await c.get('/invoices')).length).toBe(n);
    const s = await c.ok('/invoices', b);
    expect(s.entries).toEqual(p.entries);
    expect([s.taxable, s.igst, s.roundOff, s.total]).toEqual([p.totals.taxable, p.totals.igst, p.totals.roundOff, p.totals.grandTotal]);
  });
  it('the same key posts once; the same supplier bill is refused', async () => {
    const key = randomUUID(), b = { type: 'purchase', date: '2026-05-01', partyLedgerId: c.L.supplier, gstRegistrationId: c.reg, supplierInvoiceNo: 'DUP-9', lines: [line(c.L.rent, { amount: '10' })] };
    const one = await c.send('/invoices', b, key), two = await c.send('/invoices', b, key);
    expect([one.status, two.status, two.body.data.id]).toEqual([201, 200, one.body.data.id]);
    expect((await c.send('/invoices', { ...b, supplierInvoiceNo: 'dup-9' })).body.error.code).toBe('DUPLICATE_BILL');
  });
  it('a second GSTIN has its own ledgers and series', async () => {
    const reg2 = await c.ok('/gst-registrations', { gstin: gstin('27'), label: 'Mumbai' });
    const r = await sell(c, it1, '1', '100', { gstRegistrationId: reg2.id });
    expect(r.body.data).toMatchObject({ number: 'SL2/0001', cgst: '9.00', igst: '0.00' }); // 27 to 27
    const g = await c.get(`/reports/gst?from=2026-04-01&to=2027-03-31&gstRegistrationId=${reg2.id}`);
    expect(g.ledgers.output).toMatchObject({ cgst: '9.00', sgst: '9.00', igst: '0.00' });
    expect(g.sections).toEqual([expect.objectContaining({ section: 'outward', taxable: '100.00', cgst: '9.00' })]);
  });
  it('a GSTIN is unique in a company, but never blocks another customer', async () => {
    expect((await c.send('/gst-registrations', { gstin: c.regGstin })).body.error.code).toBe('DUPLICATE_GSTIN');
    const other = await buildGstCo(app);
    expect((await other.send('/gst-registrations', { gstin: c.regGstin })).status).toBe(201);
  });
  it('checks still pass', () => c.all('2027-03-31'));
});

describe('returns, stock and cancelling', () => {
  let c: Co, x: string;
  beforeAll(async () => { c = await buildGstCo(app); x = await c.item('X', 'pcs'); });

  it('stock cannot go negative, even by a backdated sale or a cancelled purchase', async () => {
    const p = await buy(c, x, '10', '100');
    expect((await sell(c, x, '11', '150')).body.error).toMatchObject({ code: 'NEGATIVE_STOCK', message: 'X would be short by 1 pcs on 10 May 2026.' });
    expect((await sell(c, x, '1', '150', {}, '2026-04-30')).body.error.code).toBe('NEGATIVE_STOCK');
    expect((await sell(c, x, '4', '150')).status).toBe(201);
    expect((await http(app).post(`${c.base}/vouchers/${p.id}/cancel`).set(c.auth)).body.error.code).toBe('NEGATIVE_STOCK');
    expect((await c.get('/reports/stock?asOf=2026-06-01')).total).toBe('600.00');
  });
  it('a failed document leaves nothing behind, not even a number', async () => {
    const before = await c.get('/invoices');
    expect((await sell(c, x, '99', '1')).status).toBe(409);
    expect((await c.get('/invoices')).length).toBe(before.length);
    const r = await sell(c, x, '1', '150');
    expect(r.body.data.number).toBe('SL/0002');
  });
  it('a sales return brings back cost, reverses tax and settles the bill', async () => {
    const s = (await sell(c, x, '2', '200', {}, '2026-05-15')).body.data;
    const before = await c.get('/reports/stock?asOf=2026-05-31');
    const cn = await c.ok('/invoices', { type: 'credit_note', date: '2026-05-20', partyLedgerId: c.L.customer, gstRegistrationId: c.reg, againstVoucherId: s.id, lines: [line(c.L.sales, { itemId: x, qty: '1', rate: '200' })] });
    expect(cn).toMatchObject({ number: 'CN/0001', total: '236.00', igst: '36.00' });
    expect(cn.entries[0]).toMatchObject({ ledgerName: 'Customer MH', cr: '236.00' });
    const after = await c.get('/reports/stock?asOf=2026-05-31');
    expect(+after.total - +before.total).toBeCloseTo(100, 2);
    const open = (await c.get(`/ledgers/${c.L.customer}/open-bills?asOf=2026-05-31`)).find((b: any) => b.billName === s.billName);
    expect(open.pending).toEqual({ dr: '236.00', cr: '' });
    const again = await c.send('/invoices', { type: 'credit_note', date: '2026-05-20', partyLedgerId: c.L.customer, gstRegistrationId: c.reg, againstVoucherId: s.id, lines: [line(c.L.sales, { itemId: x, qty: '2', rate: '200' })] });
    expect(again.body.error.code).toBe('RETURN_TOO_MUCH');
    expect((await http(app).post(`${c.base}/vouchers/${s.id}/cancel`).set(c.auth)).body.error.message).toBe('Cancel CN/0001 first.');
  });
  it('a note on a paid bill stays on account', async () => {
    const s = (await sell(c, x, '1', '100', {}, '2026-05-25')).body.data;
    await c.voucher('receipt', '2026-05-26', [{ ledgerId: c.L.bank, dr: '118.00' }, { ledgerId: c.L.customer, cr: '118.00', bills: [{ kind: 'agst_ref', billName: s.billName, amount: '118.00' }] }]);
    expect((await http(app).post(`${c.base}/vouchers/${s.id}/cancel`).set(c.auth)).body.error.code).toBe('HAS_DEPENDENTS');
    await c.ok('/invoices', { type: 'credit_note', date: '2026-05-27', partyLedgerId: c.L.customer, gstRegistrationId: c.reg, againstVoucherId: s.id, lines: [line(c.L.sales, { amount: '10' })] });
    expect((await c.get('/reports/outstanding?side=receivable&asOf=2026-05-31')).buckets.unallocated).toBe('-11.80');
  });
  it('a note above what is pending settles the rest of the bill and parks the remainder on account', async () => {
    const s = (await sell(c, x, '1', '100', {}, '2026-05-28')).body.data;
    await c.voucher('receipt', '2026-05-28', [{ ledgerId: c.L.bank, dr: '100.00' }, { ledgerId: c.L.customer, cr: '100.00', bills: [{ kind: 'agst_ref', billName: s.billName, amount: '100.00' }] }]);
    const before = +(await c.get('/reports/outstanding?side=receivable&asOf=2026-05-31')).buckets.unallocated;
    await c.ok('/invoices', { type: 'credit_note', date: '2026-05-29', partyLedgerId: c.L.customer, gstRegistrationId: c.reg, againstVoucherId: s.id, lines: [line(c.L.sales, { amount: '50' })] });
    const r = await c.get('/reports/outstanding?side=receivable&asOf=2026-05-31');
    expect(r.parties.flatMap((p: any) => p.bills).find((b: any) => b.billName === s.billName)).toBeUndefined(); // 18.00 pending, now settled
    expect((+r.buckets.unallocated - before).toFixed(2)).toBe('-41.00'); // 59.00 note less 18.00
  });
  it('a partial return is valued at the cost of its own issue, not today\'s average', async () => {
    const y = await c.item('Y', 'pcs');
    await buy(c, y, '10', '100', { supplierInvoiceNo: 'Y-1' }, '2026-05-01');
    const s = (await sell(c, y, '4', '300', {}, '2026-05-02')).body.data;
    await buy(c, y, '10', '900', { supplierInvoiceNo: 'Y-2' }, '2026-05-03');
    const at = async () => (await c.get('/reports/stock?asOf=2026-05-31')).rows.find((r: any) => r.itemId === y).value;
    expect(await at()).toBe('9600.00');
    await c.ok('/invoices', { type: 'credit_note', date: '2026-05-04', partyLedgerId: c.L.customer, gstRegistrationId: c.reg, againstVoucherId: s.id, lines: [line(c.L.sales, { itemId: y, qty: '1', rate: '300' })] });
    expect(await at()).toBe('9700.00');
  });
  it('a purchase return takes stock out and reverses credit', async () => {
    const p = await buy(c, x, '5', '100', { supplierInvoiceNo: 'R-1' }, '2026-06-01');
    const dn = await c.ok('/invoices', { type: 'debit_note', date: '2026-06-02', partyLedgerId: c.L.supplier, gstRegistrationId: c.reg, againstVoucherId: p.id, lines: [line(c.L.purchases, { itemId: x, qty: '2', rate: '100' })] });
    expect(dn.entries).toEqual([
      { ledgerName: 'Supplier', dr: '236.00', cr: '' }, { ledgerName: 'Purchases', dr: '', cr: '200.00' },
      { ledgerName: `Input CGST ${c.regGstin}`, dr: '', cr: '18.00' }, { ledgerName: `Input SGST/UTGST ${c.regGstin}`, dr: '', cr: '18.00' },
    ]);
  });
  it('cancelling an invoice undoes ledger, tax, bill and stock together', async () => {
    const snap = async () => JSON.stringify([await c.get('/reports/trial-balance?asOf=2027-03-31'), await c.get('/reports/stock?asOf=2027-03-31'), await c.get('/reports/outstanding?side=receivable&asOf=2027-03-31'),
      (await c.get(`/reports/gst?from=2026-04-01&to=2027-03-31&gstRegistrationId=${c.reg}`)).ledgers]);
    const before = await snap();
    const s = (await sell(c, x, '1', '777.77', {}, '2026-07-01')).body.data;
    expect(await snap()).not.toBe(before);
    expect((await http(app).post(`${c.base}/vouchers/${s.id}/cancel`).set(c.auth)).status).toBe(200);
    expect(await snap()).toBe(before);
  });
  it('a posted invoice cannot be edited as a voucher', async () => {
    const s = (await sell(c, x, '1', '1', {}, '2026-07-01')).body.data;
    const r = await http(app).put(`${c.base}/vouchers/${s.id}`).set(c.auth).set('If-Match', '1').send({ voucherTypeId: c.type('sales'), date: '2026-07-01', lines: [{ ledgerId: c.L.bank, dr: '1.00' }, { ledgerId: c.L.sales, cr: '1.00' }] });
    expect(r.body.error.code).toBe('INVOICE_READONLY');
  });
  it('the period lock covers invoices and stock', async () => {
    await http(app).patch(c.base).set(c.auth).send({ lockedUntil: '2026-07-31' });
    expect((await sell(c, x, '1', '1', {}, '2026-07-31')).body.error.code).toBe('PERIOD_LOCKED');
    expect((await c.send('/stock-journals', { date: '2026-07-31', consume: [{ itemId: x, qty: '1' }] })).body.error.code).toBe('PERIOD_LOCKED');
  });
  it('invoice numbers restart each year without mixing bills', async () => {
    const a = (await sell(c, x, '1', '10', {}, '2027-04-01')).body.data;
    expect(a.number).toBe('SL/0001');
    expect(a.billName).toBe('SL/0001 (2027-28)');
  });
  it('another organisation sees none of it', async () => {
    const other = await buildGstCo(app);
    const inv = (await c.get('/invoices'))[0].id;
    expect((await http(app).get(`${other.base}/invoices/${inv}`).set(other.auth)).status).toBe(404);
    expect((await http(app).get(`${c.base}/items`).set(other.auth)).status).toBe(404);
    expect((await other.get('/items'))).toEqual([]);
  });
  it('dashboard: what is due within a week, less what is already paid on it', async () => {
    const o = await buildGstCo(app);
    const bill = (no: string, dueDate: string, amount: string) => o.ok('/invoices', { type: 'purchase', date: '2026-05-01', partyLedgerId: o.L.supplier, gstRegistrationId: o.reg, supplierInvoiceNo: no, dueDate, lines: [line(o.L.rent, { amount, gstRate: '0' })] });
    const a = await bill('D1', '2026-05-12', '1000.00');
    await bill('D2', '2026-05-18', '50.50');
    await bill('D3', '2026-05-19', '900.00');
    await o.voucher('payment', '2026-05-02', [{ ledgerId: o.L.supplier, dr: '400.00', bills: [{ kind: 'agst_ref', billName: a.billName, amount: '400.00' }] }, { ledgerId: o.L.bank, cr: '400.00' }]);
    expect(await o.get('/dashboard/payables?asOf=2026-05-11')).toMatchObject({ dueThisWeek: '650.50', total: '1550.50' });
  });
  it('checks still pass', () => c.all('2027-04-30'));
});

it('random books: 150 documents, every check passes, nothing ever breaks', async () => {
  const c = await buildGstCo(app);
  let s = 424242;
  const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const int = (a: number, b: number) => a + Math.floor(rnd() * (b - a + 1));
  const pick = <T>(xs: T[]): T => xs[int(0, xs.length - 1)];
  const items = [await c.item('A', 'g', { openingQty: '500.125', openingValue: '4321.09' }), await c.item('B', 'pcs', { valuation: 'fifo' }), await c.item('C', 'kg')];
  const date = () => { const d = new Date(Date.UTC(2026, 3, 1) + int(0, 480) * 86400000); return d.toISOString().slice(0, 10); };
  const done: any[] = [], okCodes = new Set<string>();
  let posted = 0, sales = 0n, buys = 0n;
  const paise = (v: string) => BigInt(v.replace('.', ''));
  for (let n = 0; n < 150; n++) {
    const k = int(0, 9);
    const lines = (ledger: string) => Array.from({ length: int(1, 3) }, () => ({
      ledgerId: ledger, gstRate: pick(['0', '0.25', '3', '5', '18', '40']), cessRate: pick(['0', '0', '1']), itcEligible: rnd() < 0.8, taxInclusive: rnd() < 0.25,
      ...(rnd() < 0.75 ? { itemId: pick(items), qty: (int(1, 40000) / 1000).toFixed(3), rate: (int(1, 99999) / 100).toFixed(2) } : { amount: (int(100, 999999) / 100).toFixed(2) }),
      ...(rnd() < 0.3 ? { discountPct: pick(['2.5', '10', '33.333']) } : {}),
    }));
    let r: any;
    if (k <= 3) r = await c.send('/invoices', { type: 'purchase', date: date(), partyLedgerId: pick([c.L.supplier, c.L.farSupplier]), gstRegistrationId: c.reg, roundToRupee: rnd() < 0.5, reverseCharge: rnd() < 0.15, ...(rnd() < 0.2 ? { tdsRate: pick(['0.1', '2', '10']) } : {}), lines: lines(c.L.purchases) });
    else if (k <= 6) r = await c.send('/invoices', { type: 'sales', date: date(), partyLedgerId: pick([c.L.customer, c.L.local]), gstRegistrationId: c.reg, roundToRupee: rnd() < 0.5, lines: lines(c.L.sales) });
    else if (k === 7 && done.length) {
      const o = pick(done);
      r = await c.send('/invoices', { type: o.type === 'sales' ? 'credit_note' : 'debit_note', date: '2027-07-31', partyLedgerId: o.partyLedgerId, gstRegistrationId: c.reg, reverseCharge: o.reverseCharge, againstVoucherId: o.id,
        lines: o.lines.slice(0, 1).map((l: any) => ({ ledgerId: l.ledgerId, gstRate: l.gstRate, cessRate: l.cessRate, itcEligible: l.itcEligible, ...(l.itemId ? { itemId: l.itemId, qty: '1', rate: '5' } : { amount: '1.23' }) })) });
    } else if (k === 8) r = await c.send('/stock-journals', { date: date(), consume: [{ itemId: pick(items), qty: (int(1, 9000) / 1000).toFixed(3) }], produce: rnd() < 0.7 ? [{ itemId: items[1], qty: String(int(1, 9)) }] : [] });
    else if (done.length) r = await http(app).post(`${c.base}/vouchers/${pick(done).id}/cancel`).set(c.auth);
    if (!r) continue;
    if (r.status >= 400) { if (r.status >= 500) throw new Error(JSON.stringify(r.body)); okCodes.add(r.body.error.code); continue; }
    posted++;
    if (r.body.data.type === 'sales' || r.body.data.type === 'purchase') done.push(r.body.data);
  }
  expect(posted).toBeGreaterThan(50);
  for (const code of okCodes) expect(['NEGATIVE_STOCK', 'RETURN_TOO_MUCH', 'HAS_DEPENDENTS', 'VOUCHER_CANCELLED', 'BAD_REQUEST']).toContain(code);
  for (const d of ['2026-04-01', '2026-09-30', '2027-03-31', '2027-04-01', '2027-08-31']) await c.all(d);
  // Sales and purchases in the P&L, re-added from the documents by hand in whole paise.
  for (const i of await c.get('/invoices')) {
    if (i.status !== 'active') continue;
    const v = await c.get(`/invoices/${i.id}`);
    for (const l of v.lines) {
      const tax = l.itcEligible ? 0n : paise(l.cgst) + paise(l.sgst) + paise(l.igst) + paise(l.cess);
      if (v.type === 'sales') sales += paise(l.taxable);
      if (v.type === 'credit_note') sales -= paise(l.taxable);
      if (v.type === 'purchase') buys += paise(l.taxable) + tax;
      if (v.type === 'debit_note') buys -= paise(l.taxable) + tax;
    }
  }
  const pl = await c.get('/reports/profit-loss?from=2026-04-01&to=2027-12-31');
  const total = (xs: any[], n: string) => paise(xs.flatMap((g) => g.ledgers).find((l: any) => l.name === n).amount);
  expect(total(pl.trading.income, 'Sales')).toBe(sales);
  expect(total(pl.trading.expense, 'Purchases')).toBe(buys);
  const gross = sales - buys + paise(pl.trading.closingStock) - paise(pl.trading.openingStock);
  expect(paise(pl.trading.grossProfit)).toBe(gross);
  expect(pl.trading.openingStock).toBe('4321.09');
}, 120000);
