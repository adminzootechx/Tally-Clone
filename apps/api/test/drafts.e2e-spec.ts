import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { createApp, http } from './helpers';
import { buildTradingCo } from './fixtures/trading-co';

describe('voucher drafts and approval', () => {
  let app: INestApplication;
  beforeAll(async () => { app = await createApp(); });
  afterAll(async () => { await app.close(); });

  it('keeps a draft out of the books until a different user approves it', async () => {
    const t = await buildTradingCo(app);
    const owner = { Authorization: `Bearer ${t.token}` };
    const email = `maker${randomUUID()}@test.local`;
    const member = await http(app).post(`${t.base}/members`).set(owner)
      .send({ email, name: 'Maker', role: 'data_entry', password: 'correct horse battery' });
    expect(member.status).toBe(201);
    const token = (await http(app).post('/api/v1/auth/login').send({ email, password: 'correct horse battery' })).body.data.token;
    const maker = { Authorization: `Bearer ${token}` };
    const body = { voucherTypeId: t.typeId('journal'), date: '2026-11-21', lines: [
      { ledgerId: t.ledgers.rent, dr: '42.00' }, { ledgerId: t.ledgers.hdfc, cr: '42.00' },
    ] };
    const path = `${t.base}/voucher-drafts`;
    const created = await http(app).post(path).set(maker).set('Idempotency-Key', randomUUID()).send(body);
    expect(created.status).toBe(201);
    const d = created.body.data;
    expect(d).toMatchObject({ status: 'draft', version: 1, voucher_id: null });
    expect((await http(app).get(`${t.base}/vouchers`).set(owner)).body.data).toHaveLength(6);
    expect((await http(app).get(`${t.base}/voucher-drafts/${d.id}`).set(owner)).status).toBe(200);
    const submitted = await http(app).post(`${path}/${d.id}/submit`).set(maker).set('If-Match', '1').send({});
    expect(submitted.body.data).toMatchObject({ status: 'pending', version: 2, voucher_id: null });
    expect((await http(app).post(`${path}/${d.id}/approve`).set(maker).set('If-Match', '2').send({})).status).toBe(403);
    const approved = await http(app).post(`${path}/${d.id}/approve`).set(owner).set('If-Match', '2').send({});
    expect(approved.status).toBe(201);
    expect(approved.body.data).toMatchObject({ status: 'posted', version: 3, voucher: { number: 'JV/0003', totals: { dr: '42.00', cr: '42.00' } } });
    const directEdit = await http(app).put(`${t.base}/vouchers/${approved.body.data.voucher.id}`).set(owner)
      .set('If-Match', '1').send(body);
    expect(directEdit.body.error.code).toBe('APPROVED_VOUCHER_READONLY');
    expect((await http(app).get(`${t.base}/vouchers`).set(owner)).body.data).toHaveLength(7);
    expect((await http(app).post(`${path}/${d.id}/approve`).set(owner).set('If-Match', '2').send({})).body.error.code).toBe('VERSION_CONFLICT');
  });

  it('sends back, permits a maker edit, and refuses self approval', async () => {
    const t = await buildTradingCo(app);
    const owner = { Authorization: `Bearer ${t.token}` };
    const body = { voucherTypeId: t.typeId('journal'), date: '2026-11-21', lines: [
      { ledgerId: t.ledgers.rent, dr: '12.00' }, { ledgerId: t.ledgers.hdfc, cr: '12.00' },
    ] };
    const path = `${t.base}/voucher-drafts`;
    const d = (await http(app).post(path).set(owner).set('Idempotency-Key', randomUUID()).send(body)).body.data;
    await http(app).post(`${path}/${d.id}/submit`).set(owner).set('If-Match', '1').send({});
    const self = await http(app).post(`${path}/${d.id}/approve`).set(owner).set('If-Match', '2').send({});
    expect(self.body.error.code).toBe('SELF_APPROVAL');
    const back = await http(app).post(`${path}/${d.id}/return`).set(owner).set('If-Match', '2').send({ reason: 'Check the amount' });
    expect(back.body.data).toMatchObject({ status: 'draft', version: 3, return_reason: 'Check the amount' });
    const changed = await http(app).put(`${path}/${d.id}`).set(owner).set('If-Match', '3').send({ ...body, narration: 'Checked' });
    expect(changed.body.data).toMatchObject({ version: 4, return_reason: null });
    expect((await http(app).post(`${path}/${d.id}/discard`).set(owner).set('If-Match', '4').send({})).body.data.status).toBe('discarded');
  });

  it('leaves a pending draft and the books untouched if posting validation fails', async () => {
    const t = await buildTradingCo(app);
    const owner = { Authorization: `Bearer ${t.token}` };
    const email = `maker${randomUUID()}@test.local`;
    await http(app).post(`${t.base}/members`).set(owner).send({ email, name: 'Maker', role: 'data_entry', password: 'correct horse battery' });
    const token = (await http(app).post('/api/v1/auth/login').send({ email, password: 'correct horse battery' })).body.data.token;
    const maker = { Authorization: `Bearer ${token}` };
    const path = `${t.base}/voucher-drafts`;
    const d = (await http(app).post(path).set(maker).set('Idempotency-Key', randomUUID()).send({
      voucherTypeId: t.typeId('journal'), date: '2026-11-21', lines: [
        { ledgerId: t.ledgers.rent, dr: '12.00' }, { ledgerId: t.ledgers.hdfc, cr: '11.00' },
      ],
    })).body.data;
    await http(app).post(`${path}/${d.id}/submit`).set(maker).set('If-Match', '1').send({});
    const r = await http(app).post(`${path}/${d.id}/approve`).set(owner).set('If-Match', '2').send({});
    expect(r.body.error.code).toBe('UNBALANCED');
    expect((await http(app).get(`${path}/${d.id}`).set(owner)).body.data).toMatchObject({ status: 'pending', version: 2, voucher_id: null });
    expect((await http(app).get(`${t.base}/vouchers`).set(owner)).body.data).toHaveLength(6);
  });
});
