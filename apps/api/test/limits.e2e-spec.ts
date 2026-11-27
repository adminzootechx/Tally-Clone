import { INestApplication } from '@nestjs/common';
import { buildGstCo } from './fixtures/gst-co';
import { createApp, http } from './helpers';

let app: INestApplication;
beforeAll(async () => { app = await createApp(); });
afterAll(() => app.close());

describe('large requests and long lists', () => {
  let c: Awaited<ReturnType<typeof buildGstCo>>;
  beforeAll(async () => { c = await buildGstCo(app); });

  it('imports the largest statement the screen allows', async () => {
    const lines = Array.from({ length: 5000 }, (_, i) => ({
      date: '2026-05-01', description: `UPI/${100000000000 + i}/CR/SAMPLE CUSTOMER NAME/okaxis/payment for goods`, ref: String(100000000000 + i), amount: '1.00',
    }));
    const r = await c.send(`/bank/${c.L.bank}/statement`, { lines });
    expect(r.status).toBe(200);
    expect(r.body.data).toEqual({ added: 5000, skipped: 0 });
  }, 60000);

  it('still refuses an absurdly large request', async () => {
    const r = await http(app).post('/api/v1/auth/login').send({ email: 'a@b.test', password: 'x', pad: 'a'.repeat(6 * 1024 * 1024) });
    expect(r.status).toBe(413);
  });

  it('pages through every invoice, newest first, without repeats or gaps', async () => {
    const made: string[] = [];
    for (let i = 0; i < 7; i++) {
      made.push((await c.ok('/invoices', { type: 'sales', date: `2026-05-0${1 + (i % 3)}`, partyLedgerId: c.L.customer, gstRegistrationId: c.reg, lines: [{ ledgerId: c.L.sales, amount: '10', gstRate: '0' }] })).id);
    }
    const seen: any[] = [];
    let cursor: string | null = null, pages = 0;
    do {
      const r: any = await http(app).get(`${c.base}/invoices?type=sales&limit=3${cursor ? `&cursor=${cursor}` : ''}`).set(c.auth);
      expect(r.status).toBe(200);
      seen.push(...r.body.data);
      cursor = r.body.meta.nextCursor;
      pages++;
    } while (cursor);
    expect(pages).toBe(3);
    expect(seen.map((x) => x.id).sort()).toEqual([...made].sort());
    expect(seen.map((x) => x.date)).toEqual(seen.map((x) => x.date).sort().reverse());
  });

  it('keeps the plain list working and refuses a bad cursor', async () => {
    expect((await c.get('/invoices?type=sales')).length).toBe(7);
    expect((await http(app).get(`${c.base}/invoices?cursor=nonsense`).set(c.auth)).body.error.code).toBe('BAD_CURSOR');
  });
});
