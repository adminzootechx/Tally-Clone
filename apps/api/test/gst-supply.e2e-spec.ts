import { INestApplication } from '@nestjs/common';
import { buildGstCo, gstin } from './fixtures/gst-co';
import { createApp, http } from './helpers';

let app: INestApplication;
beforeAll(async () => { app = await createApp(); });
afterAll(() => app.close());

describe('tax by location and type of supply', () => {
  let c: Awaited<ReturnType<typeof buildGstCo>>;
  let abroad: string, sezHere: string, nowhere: string;
  const patch = (p: string, b: object) => http(app).patch(c.base + p).set(c.auth).send(b);
  const body = (party: string, o: object = {}) => ({ type: 'sales', date: '2026-05-10', partyLedgerId: party, gstRegistrationId: c.reg, lines: [{ ledgerId: c.L.sales, amount: '1000', gstRate: '18', hsn: '7113' }], ...o });
  const preview = (b: object) => c.send('/invoices/preview', b);
  beforeAll(async () => {
    c = await buildGstCo(app);
    abroad = await c.led('Dubai Buyer', 'Sundry Debtors', { billwise: true, address: 'Deira, Dubai, UAE' });
    sezHere = await c.led('SEZ Unit Surat', 'Sundry Debtors', { billwise: true, gstin: gstin('24') });
    nowhere = await c.led('No State Buyer', 'Sundry Debtors', { billwise: true });
  });

  it('warns when a customer has no state, instead of silently taxing the sale as local', async () => {
    const r = (await preview(body(nowhere))).body.data;
    expect(r).toMatchObject({ interState: false, placeOfSupply: '24' });
    expect(r.warnings[0]).toBe('No State Buyer has no state or GSTIN, so this is taxed as a sale within Gujarat. Choose the place of supply if the buyer is elsewhere.');
    expect((await preview(body(nowhere, { placeOfSupply: '24' }))).body.data.warnings).toEqual([]);
    expect((await preview(body(c.L.local))).body.data.warnings).toEqual([]);
  });

  it('returns a breakdown by rate with the previewed and the saved invoice', async () => {
    const lines = [{ ledgerId: c.L.sales, amount: '1000', gstRate: '18' }, { ledgerId: c.L.sales, amount: '200', gstRate: '3' }];
    const want = [
      { gstRate: '3', halfRate: '1.5', taxable: '200.00', cgst: '3.00', sgst: '3.00', igst: '0.00', cess: '0.00', tax: '6.00' },
      { gstRate: '18', halfRate: '9', taxable: '1000.00', cgst: '90.00', sgst: '90.00', igst: '0.00', cess: '0.00', tax: '180.00' },
    ];
    expect((await preview(body(c.L.local, { lines }))).body.data.taxBreakup).toEqual(want);
    expect((await c.ok('/invoices', body(c.L.local, { lines }))).taxBreakup).toEqual(want);
  });

  it('charges IGST to a SEZ unit in the same state', async () => {
    const r = await c.ok('/invoices', body(sezHere, { supplyType: 'sez_wp' }));
    expect(r).toMatchObject({ supplyType: 'sez_wp', interState: true, placeOfSupply: '24', igst: '180.00', cgst: '0.00', sgst: '0.00', total: '1180.00' });
  });

  it('keeps ordinary location rules for a deemed export', async () => {
    expect(await c.ok('/invoices', body(sezHere, { supplyType: 'deemed_export' }))).toMatchObject({ interState: false, cgst: '90.00', sgst: '90.00', igst: '0.00' });
  });

  it('exports with tax as IGST, with no Indian place of supply', async () => {
    const r = await c.ok('/invoices', body(abroad, { supplyType: 'export_wp', placeOfSupply: '24' }));
    expect(r).toMatchObject({ interState: true, placeOfSupply: null, igst: '180.00', total: '1180.00' });
  });

  it('charges nothing under bond or LUT, keeps the rate, and asks for the LUT number', async () => {
    const first = (await preview(body(abroad, { supplyType: 'export_wop' }))).body.data;
    expect(first.warnings).toEqual(['No LUT or bond number is saved for this GSTIN. Add it under Set up so it prints on the invoice.']);
    expect((await patch(`/gst-registrations/${c.reg}`, { lutRef: ' AD240326000123X ' })).body.data.lutRef).toBe('AD240326000123X');
    expect((await c.get('/gst-registrations'))[0].lutRef).toBe('AD240326000123X');
    const r = await c.ok('/invoices', body(abroad, { supplyType: 'export_wop' }));
    expect(r).toMatchObject({ igst: '0.00', cgst: '0.00', total: '1000.00' });
    expect(r.lines[0].gstRate).toBe('18.000000');
    expect(r.entries).toEqual([{ ledgerName: 'Dubai Buyer', dr: '1000.00', cr: '' }, { ledgerName: 'Sales', dr: '', cr: '1000.00' }]);
    expect(r.print.lutRef).toBe('AD240326000123X');
    expect(r.warnings).toEqual([]);
  });

  it('refuses types that do not fit the buyer or the document', async () => {
    const bad = async (b: object) => (await c.send('/invoices', b)).body.error;
    expect((await bad(body(c.L.customer, { supplyType: 'export_wp' }))).field).toBe('partyLedgerId');
    expect((await bad(body(c.L.local, { supplyType: 'export_wop' }))).field).toBe('partyLedgerId');
    expect((await bad(body(abroad, { supplyType: 'sez_wop' }))).field).toBe('partyLedgerId');
    expect((await bad(body(abroad, { supplyType: 'deemed_export' }))).field).toBe('partyLedgerId');
    expect((await bad(body(abroad, { supplyType: 'free' }))).field).toBe('supplyType');
    expect((await bad(body(sezHere, { supplyType: 'sez_wp', reverseCharge: true }))).field).toBe('reverseCharge');
    expect((await bad(body(c.L.supplier, { type: 'purchase', supplyType: 'sez_wp', lines: [{ ledgerId: c.L.rent, amount: '1', gstRate: '0' }] }))).field).toBe('supplyType');
    expect((await bad(body(abroad, { supplyType: 'export_wop', gstRegistrationId: undefined, lines: [{ ledgerId: c.L.sales, amount: '1', gstRate: '0' }] }))).code).toBe('GST_REGISTRATION_REQUIRED');
  });

  it('makes a credit note follow the type of its invoice', async () => {
    const s = await c.ok('/invoices', body(abroad, { supplyType: 'export_wop' }));
    const note = body(abroad, { type: 'credit_note', date: '2026-05-11', againstVoucherId: s.id });
    expect((await c.send('/invoices', note)).body.error.field).toBe('supplyType');
    expect((await c.send('/invoices', { ...note, supplyType: 'export_wop' })).status).toBe(201);
  });

  it('carries them into GSTR-1 and GSTR-3B, and the books still agree', async () => {
    const one = await c.get(`/reports/gstr1?month=2026-05&gstRegistrationId=${c.reg}`);
    expect(one.json.exp.map((x: any) => [x.exp_typ, x.inv.length])).toEqual([['WPAY', 1], ['WOPAY', 2]]);
    expect(one.json.cdnur.map((x: any) => x.typ)).toEqual(['EXPWOP']);
    expect(one.json.b2b.flatMap((x: any) => x.inv.map((i: any) => i.inv_typ)).sort()).toEqual(['DE', 'SEWP']);
    const three = await c.get(`/reports/gstr3b?month=2026-05&gstRegistrationId=${c.reg}`);
    // SEZ 1000 + export with tax 1000 + exports under LUT 2000 - credit note 1000
    expect(three.json.sup_details.osup_zero).toEqual({ txval: 3000, iamt: 360, csamt: 0 });
    await c.all('2026-05-31');
  });
});
