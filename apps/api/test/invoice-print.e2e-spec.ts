import { INestApplication } from '@nestjs/common';
import { buildGstCo } from './fixtures/gst-co';
import { createApp, http } from './helpers';

let app: INestApplication;
beforeAll(async () => { app = await createApp(); });
afterAll(() => app.close());

describe('what a printed invoice shows', () => {
  let c: Awaited<ReturnType<typeof buildGstCo>>;
  const patch = (p: string, b: object) => http(app).patch(c.base + p).set(c.auth).send(b);
  const sale = () => c.ok('/invoices', { type: 'sales', date: '2026-05-10', partyLedgerId: c.L.customer, gstRegistrationId: c.reg, lines: [{ ledgerId: c.L.sales, amount: '1000', gstRate: '18', hsn: '7113' }] });
  beforeAll(async () => { c = await buildGstCo(app); });

  it('saves and returns addresses, contacts, bank details and terms', async () => {
    const co = await patch('', { address: ' 12 Ring Road\nSurat 395002 ', phone: '98765 43210', email: 'accounts@maker.test', bankDetails: 'HDFC 0001, IFSC HDFC0000001', invoiceTerms: 'Payment in 30 days.' });
    expect(co.body.data).toMatchObject({ address: '12 Ring Road\nSurat 395002', phone: '98765 43210', email: 'accounts@maker.test', bankDetails: 'HDFC 0001, IFSC HDFC0000001', invoiceTerms: 'Payment in 30 days.' });
    expect((await patch(`/ledgers/${c.L.customer}`, { address: '4 MG Road\nPune 411001' })).body.data.address).toBe('4 MG Road\nPune 411001');
    expect((await patch(`/gst-registrations/${c.reg}`, { address: 'Plot 7, GIDC\nSurat' })).body.data.address).toBe('Plot 7, GIDC\nSurat');
    expect((await c.get('/gst-registrations'))[0].address).toBe('Plot 7, GIDC\nSurat');
  });

  it('keeps the details as they were when the invoice was made', async () => {
    const inv = await sale();
    const was = {
      company: { name: 'Maker Co', address: 'Plot 7, GIDC\nSurat', gstin: c.regGstin, stateCode: '24', phone: '98765 43210', email: 'accounts@maker.test' },
      party: { name: 'Customer MH', address: '4 MG Road\nPune 411001', stateCode: '27' },
      bankDetails: 'HDFC 0001, IFSC HDFC0000001', terms: 'Payment in 30 days.',
    };
    expect(inv.print).toMatchObject(was);
    await patch('', { address: 'New office', bankDetails: null });
    await patch(`/gst-registrations/${c.reg}`, { address: null });
    await patch(`/ledgers/${c.L.customer}`, { name: 'Renamed Customer', address: 'Elsewhere' });
    const again = await c.get(`/invoices/${inv.id}`);
    expect(again.print).toMatchObject(was);
    expect(again.party).toBe('Customer MH');
    expect((await c.get('/invoices'))[0].party).toBe('Customer MH');
  });

  it('a note names the invoice it is raised against', async () => {
    const s = await sale();
    const cn = await c.ok('/invoices', { type: 'credit_note', date: '2026-05-11', partyLedgerId: c.L.customer, gstRegistrationId: c.reg, againstVoucherId: s.id, lines: [{ ledgerId: c.L.sales, amount: '10', gstRate: '18' }] });
    expect(cn.against).toEqual({ number: s.number, date: '2026-05-10' });
    expect(s.against).toBeNull();
  });

  it('uses the company address when the GSTIN has none of its own', async () => {
    expect((await sale()).print.company.address).toBe('New office');
  });

  it('records the change history of a registration', async () => {
    const log = await c.get('/edit-log?entity=gst_registration&limit=10');
    expect(log.some((x: any) => x.action === 'alter')).toBe(true);
  });

  it('refuses bad input and another organisation', async () => {
    expect((await patch('', { email: 'nope' })).body.error.field).toBe('email');
    expect((await patch('', { address: 'x'.repeat(501) })).body.error.field).toBe('address');
    const other = await buildGstCo(app);
    expect((await http(app).patch(`${other.base}/gst-registrations/${c.reg}`).set(other.auth).send({ address: 'x' })).status).toBe(404);
  });
});
