import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { buildGstCo } from './fixtures/gst-co';
import { createApp, http } from './helpers';

let app: INestApplication;
beforeAll(async () => { app = await createApp(); });
afterAll(async () => { await app.close(); });

describe('posting and approval limits by person', () => {
  let c: Awaited<ReturnType<typeof buildGstCo>>;
  const person = async (role: string) => {
    const email = `p${randomUUID()}@test.local`;
    const m = await http(app).post(`${c.base}/members`).set(c.auth).send({ email, name: role, role, password: 'correct horse battery' });
    const token = (await http(app).post('/api/v1/auth/login').send({ email, password: 'correct horse battery' })).body.data.token;
    return { id: m.body.data.userId as string, auth: { Authorization: `Bearer ${token}` } };
  };
  const limits = (userId: string, b: object, auth: Record<string, string> = c.auth) => http(app).patch(`${c.base}/members/${userId}`).set(auth).send(b);
  const pay = (amount: string) => ({ voucherTypeId: c.type('payment'), date: '2026-06-10', lines: [{ ledgerId: c.L.rent, dr: amount }, { ledgerId: c.L.bank, cr: amount }] });
  const post = (auth: Record<string, string>, b: object) => http(app).post(`${c.base}/vouchers`).set(auth).set('Idempotency-Key', randomUUID()).send(b);

  beforeAll(async () => { c = await buildGstCo(app); });

  it('sets limits on a member without touching the role, and lists them', async () => {
    const a = await person('accountant');
    const r = await limits(a.id, { postLimit: '10000', approveLimit: '50000.00' });
    expect(r.status).toBe(200);
    const m = (await c.get('/members')).find((x: any) => x.userId === a.id);
    expect(m).toMatchObject({ role: 'accountant', postLimit: '10000.00', approveLimit: '50000.00' });
    expect((await limits(a.id, { postLimit: '-1' })).body.error.field).toBe('postLimit');
    expect((await limits(a.id, { postLimit: null })).status).toBe(200);
    expect((await c.get('/members')).find((x: any) => x.userId === a.id).postLimit).toBeNull();
  });

  it('sends a voucher over the post limit to approval, and refuses an alter above it', async () => {
    const a = await person('accountant');
    await limits(a.id, { postLimit: '10000.00' });
    expect((await post(a.auth, pay('10000.00'))).status).toBe(201);
    const over = await post(a.auth, pay('10000.01'));
    expect(over.status).toBe(403);
    expect(over.body.error).toMatchObject({ code: 'OVER_POST_LIMIT', message: 'You can post up to ₹10,000.00. Save this ₹10,000.01 voucher for approval.' });
    const v = (await post(a.auth, pay('500.00'))).body.data;
    const put = await http(app).put(`${c.base}/vouchers/${v.id}`).set(a.auth).set('If-Match', String(v.version)).send(pay('20000.00'));
    expect(put.body.error.code).toBe('OVER_POST_LIMIT');
    const d = await http(app).post(`${c.base}/voucher-drafts`).set(a.auth).set('Idempotency-Key', randomUUID()).send(pay('20000.00'));
    expect(d.status).toBe(201);
  });

  it('lets an approver approve only up to their limit; owners are never limited', async () => {
    const maker = await person('data_entry'), checker = await person('accountant');
    await limits(checker.id, { approveLimit: '1000.00' });
    const draft = async (amount: string) => {
      const d = (await http(app).post(`${c.base}/voucher-drafts`).set(maker.auth).set('Idempotency-Key', randomUUID()).send(pay(amount))).body.data;
      await http(app).post(`${c.base}/voucher-drafts/${d.id}/submit`).set(maker.auth).set('If-Match', '1').send({});
      return d.id as string;
    };
    const big = await draft('1500.00');
    const no = await http(app).post(`${c.base}/voucher-drafts/${big}/approve`).set(checker.auth).set('If-Match', '2').send({});
    expect(no.body.error).toMatchObject({ code: 'OVER_APPROVAL_LIMIT', message: 'This draft is ₹1,500.00; you can approve up to ₹1,000.00. Ask someone with a higher limit.' });
    expect((await http(app).post(`${c.base}/voucher-drafts/${await draft('1000.00')}/approve`).set(checker.auth).set('If-Match', '2').send({})).status).toBe(201);
    const me = (await c.get('/members')).find((x: any) => x.role === 'owner');
    expect((await limits(me.userId, { approveLimit: '1.00' })).body.error.code).toBe('OWNER_UNLIMITED');
    expect((await http(app).post(`${c.base}/voucher-drafts/${big}/approve`).set(c.auth).set('If-Match', '2').send({})).status).toBe(201);
  });

  it('only people who manage users can change limits', async () => {
    const a = await person('accountant');
    expect((await limits(a.id, { postLimit: '1.00' }, a.auth)).status).toBe(403);
  });
});
