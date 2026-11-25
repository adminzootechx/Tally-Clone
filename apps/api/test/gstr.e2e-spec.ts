import { INestApplication } from '@nestjs/common';
import Decimal from 'decimal.js';
import { buildGstCo } from './fixtures/gst-co';
import { createApp, http } from './helpers';

let app: INestApplication;
beforeAll(async () => { app = await createApp(); });
afterAll(() => app.close());

it('GSTR-1 and GSTR-3B for a month agree with the invoices and the ledgers', async () => {
  const c = await buildGstCo(app);
  const walkin = await c.led('Walk-in KA', 'Sundry Debtors', { partyStateCode: '29' });
  const L = (ledgerId: string, amount: string, gstRate: string, o: object = {}) => ({ ledgerId, amount, gstRate, hsn: '7113', ...o });
  const inv = (type: string, partyLedgerId: string, lines: object[], o: object = {}) =>
    c.ok('/invoices', { type, date: '2026-11-12', partyLedgerId, gstRegistrationId: c.reg, lines, ...o });
  const s1 = await inv('sales', c.L.customer, [L(c.L.sales, '1000', '3'), L(c.L.sales, '200', '0')]);
  const large = await inv('sales', walkin, [L(c.L.sales, '150000', '3')]);
  await inv('sales', c.L.local, [L(c.L.sales, '500', '18', { hsn: '9983' })]);
  const gone = await inv('sales', c.L.local, [L(c.L.sales, '10', '18')]);
  await http(app).post(`${c.base}/vouchers/${gone.id}/cancel`).set(c.auth).expect(200);
  await inv('credit_note', c.L.customer, [L(c.L.sales, '100', '3')], { againstVoucherId: s1.id });
  await inv('credit_note', walkin, [L(c.L.sales, '1000', '3')], { againstVoucherId: large.id });
  await inv('purchase', c.L.supplier, [L(c.L.purchases, '2000', '18'), L(c.L.purchases, '100', '18', { itcEligible: false })], { supplierInvoiceNo: 'P-1' });
  await inv('purchase', c.L.unregistered, [L(c.L.rent, '1000', '5', { hsn: '9972' })], { reverseCharge: true });
  await inv('sales', c.L.customer, [L(c.L.sales, '999', '3')], { date: '2026-10-30' }); // other month

  const q = `month=2026-11&gstRegistrationId=${c.reg}`;
  const r1 = await c.get(`/reports/gstr1?${q}`), j = r1.json;
  expect(j).toMatchObject({ gstin: c.regGstin, fp: '112026' });
  expect(j.b2b[0]).toMatchObject({ ctin: (await c.get(`/ledgers/${c.L.customer}`)).gstin, inv: [{ inum: 'SL/0001', idt: '12-11-2026', val: 1230, pos: '27', itms: [{ itm_det: { txval: 1000, rt: 3, iamt: 30 } }] }] });
  expect(j.b2cl).toEqual([{ pos: '29', inv: [{ inum: 'SL/0002', idt: '12-11-2026', val: 154500, itms: [{ num: 1, itm_det: { txval: 150000, rt: 3, iamt: 4500, csamt: 0 } }] }] }]);
  expect(j.b2cs).toEqual([{ sply_ty: 'INTRA', pos: '24', typ: 'OE', rt: 18, txval: 500, camt: 45, samt: 45, csamt: 0 }]);
  expect(j.cdnr[0].nt).toEqual([expect.objectContaining({ nt_num: 'CN/0001', val: 103 })]);
  expect(j.cdnur).toEqual([{ typ: 'B2CL', ntty: 'C', nt_num: 'CN/0002', nt_dt: '12-11-2026', val: 1030, pos: '29', itms: [{ num: 1, itm_det: { txval: 1000, rt: 3, iamt: 30, csamt: 0 } }] }]);
  expect(j.nil).toEqual({ inv: [{ sply_ty: 'INTRB2B', nil_amt: 200, expt_amt: 0, ngsup_amt: 0 }] });
  expect(j.doc_issue.doc_det[0].docs[0]).toEqual({ num: 1, from: 'SL/0001', to: 'SL/0004', totnum: 4, cancel: 1, net_issue: 3 });
  expect(JSON.stringify(j)).not.toContain('SL/0005');

  // Second route: the GST report sums invoice lines in SQL.
  const g = await c.get(`/reports/gst?from=2026-11-01&to=2026-11-30&gstRegistrationId=${c.reg}`);
  const sec = (k: string) => g.sections.find((s: any) => s.section === k);
  for (const h of ['taxable', 'igst', 'cgst', 'sgst', 'cess']) {
    expect(r1.summary.reduce((a: Decimal, s: any) => a.plus(s[h]), new Decimal(0)).toFixed(2)).toBe(new Decimal(sec('outward')[h]).toFixed(2));
  }
  const r3 = await c.get(`/reports/gstr3b?${q}`), k = r3.json;
  expect(k.sup_details.osup_det).toEqual({ txval: 150400, iamt: 4497, camt: 45, samt: 45, csamt: 0 });
  expect(k.sup_details.osup_nil_exmp).toEqual({ txval: 200 });
  expect(k.sup_details.isup_rev).toEqual({ txval: 1000, iamt: 0, camt: 25, samt: 25, csamt: 0 });
  expect(k.inter_sup.unreg_details).toEqual([{ pos: '29', txval: 149000, iamt: 4470 }]);
  expect(k.itc_elg.itc_rev[0]).toEqual({ ty: 'RUL', iamt: 0, camt: 9, samt: 9, csamt: 0 });
  // Net credit equals eligible credit by the other route, and what the input ledgers hold.
  const eligible = new Decimal(sec('inward').eligibleTax).plus(sec('inwardReverseCharge').eligibleTax);
  const net = k.itc_elg.itc_net;
  expect(new Decimal(net.iamt).plus(net.camt).plus(net.samt).plus(net.csamt).toFixed(2)).toBe(eligible.toFixed(2));
  expect({ camt: net.camt, samt: net.samt }).toEqual({ camt: Number(g.ledgers.input.cgst), samt: Number(g.ledgers.input.sgst) });

  expect((await c.send(`/reports/gstr1?month=2026-13&gstRegistrationId=${c.reg}`, {})).status).toBe(404); // GET only
  expect((await http(app).get(`${c.base}/reports/gstr1?month=2026-13&gstRegistrationId=${c.reg}`).set(c.auth)).body.error.code).toBe('BAD_REQUEST');
  await c.all('2026-11-30');
});
