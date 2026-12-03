import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { buildGstCo } from './fixtures/gst-co';
import { createApp, http } from './helpers';

let app: INestApplication;
beforeAll(async () => { app = await createApp(); });
afterAll(() => app.close());

type Co = Awaited<ReturnType<typeof buildGstCo>>;

describe('proforma invoices', () => {
  let c: Co;
  let fg: string;

  beforeAll(async () => {
    c = await buildGstCo(app);
    fg = await c.item('Widget', 'pcs');
    await http(app).patch(c.base).set(c.auth).send({
      address: '12 Ring Road\nSurat',
      bankDetails: 'HDFC 0001',
      invoiceTerms: 'Advance 50% against proforma.',
    }).expect(200);
  });

  const payload = (o: object = {}) => ({
    date: '2026-05-10',
    validUntil: '2026-05-25',
    dueDate: '2026-06-09',
    partyLedgerId: c.L.customer,
    gstRegistrationId: c.reg,
    narration: 'Quote for Widget batch',
    lines: [{ itemId: fg, ledgerId: c.L.sales, qty: '10', rate: '1000', gstRate: '18' }],
    ...o,
  });

  it('previews, creates gap-free PF/0001 with idempotency, and leaves books, stock and GST untouched', async () => {
    const tbBefore = await c.get('/reports/trial-balance?asOf=2026-05-31');
    const pre = await c.ok('/proforma-invoices/preview', payload());
    expect(pre.totals).toMatchObject({ taxable: '10000.00', igst: '1800.00', grandTotal: '11800.00' });
    expect(pre.interState).toBe(true);

    // Works even with zero stock on hand (non-posting quote).
    const key = randomUUID();
    const r1 = await http(app).post(`${c.base}/proforma-invoices`).set({ ...c.auth, 'Idempotency-Key': key }).send(payload());
    expect(r1.status).toBe(201);
    const pf = r1.body.data;
    expect(pf).toMatchObject({
      type: 'proforma',
      number: 'PF/0001',
      status: 'open',
      version: 1,
      taxable: '10000.00',
      igst: '1800.00',
      total: '11800.00',
      validUntil: '2026-05-25',
      dueDate: '2026-06-09',
    });
    expect(pf.print).toMatchObject({
      company: { name: 'Maker Co', gstin: c.regGstin },
      party: { name: 'Customer MH' },
      bankDetails: 'HDFC 0001',
      terms: 'Advance 50% against proforma.',
    });

    // Idempotent replay returns 200 and same id.
    const r2 = await http(app).post(`${c.base}/proforma-invoices`).set({ ...c.auth, 'Idempotency-Key': key }).send(payload());
    expect(r2.status).toBe(200);
    expect(r2.body.data.id).toBe(pf.id);

    // Listed in proforma-invoices list.
    const listed = await c.get('/proforma-invoices');
    expect(listed[0]).toMatchObject({ id: pf.id, number: 'PF/0001', status: 'open', total: '11800.00' });

    // Zero effect on Trial Balance, P&L, Receivables, Stock, GSTR-1, and Books Health.
    const tb = await c.get('/reports/trial-balance?asOf=2026-05-31');
    expect(tb.totals).toEqual(tbBefore.totals);
    const pl = await c.get('/reports/profit-loss?from=2026-04-01&to=2027-03-31');
    expect(pl.netProfit).toBe('0.00');
    const out = await c.get('/reports/outstanding?side=receivable&asOf=2026-05-31');
    expect(out.total).toBe('0.00');
    const stock = await c.get('/reports/stock?asOf=2026-05-31');
    expect(stock.total).toBe('0.00');
    const gstr1 = await c.get(`/reports/gstr1?month=2026-05&gstRegistrationId=${c.reg}`);
    expect(gstr1.summary).toEqual([]);
    expect(gstr1.documents.issued).toBe(0);
    await c.all('2026-05-31');
  });

  it('edits an open proforma with If-Match optimistic locking and cancels cleanly', async () => {
    const pf = await c.ok('/proforma-invoices', payload());
    expect(pf.number).toBe('PF/0002');

    // Missing or stale If-Match rejected.
    expect((await http(app).put(`${c.base}/proforma-invoices/${pf.id}`).set(c.auth).send(payload())).status).toBe(400);
    expect((await http(app).put(`${c.base}/proforma-invoices/${pf.id}`).set({ ...c.auth, 'If-Match': '99' }).send(payload())).body.error.code).toBe('VERSION_CONFLICT');

    // Cross-FY move rejected.
    const fyErr = await http(app).put(`${c.base}/proforma-invoices/${pf.id}`).set({ ...c.auth, 'If-Match': '1' }).send(payload({ date: '2027-04-01', validUntil: '2027-04-10' }));
    expect(fyErr.body.error.code).toBe('FY_CHANGE');

    // Valid edit increments version and updates totals.
    const upd = await http(app).put(`${c.base}/proforma-invoices/${pf.id}`)
      .set({ ...c.auth, 'If-Match': '1' })
      .send(payload({ lines: [{ itemId: fg, ledgerId: c.L.sales, qty: '15', rate: '1000', gstRate: '18' }] }));
    expect(upd.status).toBe(200);
    expect(upd.body.data).toMatchObject({ version: 2, taxable: '15000.00', igst: '2700.00', total: '17700.00' });

    // Cancel and verify no further edits or conversions allowed.
    const can = await c.ok(`/proforma-invoices/${pf.id}/cancel`);
    expect(can.status).toBe('cancelled');
    expect((await http(app).put(`${c.base}/proforma-invoices/${pf.id}`).set({ ...c.auth, 'If-Match': '3' }).send(payload())).body.error.code).toBe('PROFORMA_CANCELLED');
    expect((await c.send(`/proforma-invoices/${pf.id}/convert`, { date: '2026-05-12' })).body.error.code).toBe('PROFORMA_CANCELLED');

    const log = await c.get(`/edit-log?entity=proforma_invoice&entityId=${pf.id}`);
    expect(log.map((x: any) => x.action)).toEqual(['cancel', 'alter', 'create']);
  });

  it('converts an open proforma into a sales invoice (one-click and form flow), enforcing stock and preventing double conversion', async () => {
    const pf = await c.ok('/proforma-invoices', payload());
    expect(pf.number).toBe('PF/0003');

    // Converting before stock exists fails cleanly and leaves proforma open.
    const noStock = await c.send(`/proforma-invoices/${pf.id}/convert`, { date: '2026-05-12' });
    expect(noStock.body.error.code).toBe('NEGATIVE_STOCK');
    expect((await c.get(`/proforma-invoices/${pf.id}`)).status).toBe('open');

    // Buy enough stock, then convert.
    await c.ok('/invoices', {
      type: 'purchase', date: '2026-05-01', partyLedgerId: c.L.supplier, gstRegistrationId: c.reg, supplierInvoiceNo: 'SUP-PF',
      lines: [{ itemId: fg, ledgerId: c.L.purchases, qty: '25', rate: '600', gstRate: '18' }],
    });

    const convKey = randomUUID();
    const conv1 = await http(app).post(`${c.base}/proforma-invoices/${pf.id}/convert`)
      .set({ ...c.auth, 'Idempotency-Key': convKey })
      .send({ date: '2026-05-12' });
    expect(conv1.status).toBe(201);
    const inv = conv1.body.data;
    expect(inv).toMatchObject({
      type: 'sales',
      date: '2026-05-12',
      taxable: '10000.00',
      igst: '1800.00',
      total: '11800.00',
      fromProforma: { id: pf.id, number: pf.number },
    });

    // Idempotent replay with same key returns 200 and same invoice.
    const convReplay = await http(app).post(`${c.base}/proforma-invoices/${pf.id}/convert`)
      .set({ ...c.auth, 'Idempotency-Key': convKey })
      .send({ date: '2026-05-12' });
    expect(convReplay.status).toBe(200);
    expect(convReplay.body.data.id).toBe(inv.id);

    // Proforma is now converted and cannot be converted again, edited, or cancelled.
    const pfAfter = await c.get(`/proforma-invoices/${pf.id}`);
    expect(pfAfter).toMatchObject({
      status: 'converted',
      convertedVoucherId: inv.id,
      convertedVoucher: { id: inv.id, number: inv.number, date: '2026-05-12', status: 'active' },
    });
    expect((await c.send(`/proforma-invoices/${pf.id}/convert`, { date: '2026-05-12' })).body.error.code).toBe('PROFORMA_ALREADY_CONVERTED');
    expect((await http(app).put(`${c.base}/proforma-invoices/${pf.id}`).set({ ...c.auth, 'If-Match': String(pfAfter.version) }).send(payload())).body.error.code).toBe('PROFORMA_ALREADY_CONVERTED');
    expect((await c.send(`/proforma-invoices/${pf.id}/cancel`)).body.error.code).toBe('PROFORMA_ALREADY_CONVERTED');

    // Converting via POST /invoices with proformaInvoiceId (form-edit path) also marks converted.
    const pf2 = await c.ok('/proforma-invoices', payload({ lines: [{ itemId: fg, ledgerId: c.L.sales, qty: '5', rate: '1000', gstRate: '18' }] }));
    const inv2 = await c.ok('/invoices', {
      type: 'sales', date: '2026-05-15', partyLedgerId: c.L.customer, gstRegistrationId: c.reg, proformaInvoiceId: pf2.id,
      lines: [{ itemId: fg, ledgerId: c.L.sales, qty: '5', rate: '1100', gstRate: '18' }],
    });
    expect(inv2.fromProforma).toEqual({ id: pf2.id, number: pf2.number });
    expect((await c.get(`/proforma-invoices/${pf2.id}`)).status).toBe('converted');

    // Books health and GSTR-1 reflect the real converted sales invoices.
    const gstr1After = await c.get(`/reports/gstr1?month=2026-05&gstRegistrationId=${c.reg}`);
    expect(gstr1After.documents.issued).toBe(2);
    await c.all('2026-05-31');
  });

  it('enforces tenant isolation and validation errors', async () => {
    const pf = await c.ok('/proforma-invoices', payload());
    const other = await buildGstCo(app);
    expect((await http(app).get(`${other.base}/proforma-invoices/${pf.id}`).set(other.auth)).status).toBe(404);
    expect((await http(app).post(`${other.base}/proforma-invoices/${pf.id}/convert`).set({ ...other.auth, 'Idempotency-Key': randomUUID() }).send({})).status).toBe(404);

    const badDates = await c.send('/proforma-invoices', payload({ date: '2026-05-20', validUntil: '2026-05-10' }));
    expect(badDates.status).toBe(400);
    expect(badDates.body.error.field).toBe('validUntil');
  });
});
