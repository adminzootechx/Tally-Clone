import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { Kysely } from 'kysely';
import { DB } from '../src/db/database';
import { withOrgTx } from '../src/db/tx';
import { createApp, http } from './helpers';

const PW = 'correct horse battery';
const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });

describe('outstanding bills and ageing', () => {
  let app: INestApplication;
  let db: Kysely<DB>;
  beforeAll(async () => { app = await createApp(); db = app.get(DB); });
  afterAll(async () => { await app.close(); });

  const setup = async () => {
    const s = await http(app).post('/api/v1/auth/signup')
      .send({ orgName: 'Org', name: 'Own', email: `ob${Date.now()}${Math.random()}@t.test`, password: PW });
    const token = s.body.data.token as string;
    const companyId = (await http(app).post('/api/v1/companies').set(bearer(token)).send({ name: 'Acme', stateCode: '27', booksFrom: '2026-04-01' })).body.data.id as string;
    const orgId = (await http(app).get('/api/v1/me').set(bearer(token))).body.data.orgId as string;
    const base = `/api/v1/companies/${companyId}`;
    const groups = (await http(app).get(`${base}/groups`).set(bearer(token))).body.data as any[];
    const mk = async (name: string, group: string, extra: object = {}) =>
      (await http(app).post(`${base}/ledgers`).set(bearer(token)).send({ name, groupId: groups.find((g) => g.name === group).id, ...extra })).body.data.id as string;
    const L = {
      mehta: await mk('Mehta', 'Sundry Debtors', { billwise: true, defaultCreditDays: 30 }),
      sales: await mk('Sales', 'Sales Accounts'),
      bank: await mk('HDFC', 'Bank Accounts'),
      vendor: await mk('Vendor', 'Sundry Creditors', { billwise: true, defaultCreditDays: 30 }),
      purch: await mk('Purchases', 'Purchase Accounts'),
    };
    const types = await withOrgTx(db, orgId, (tx) => tx.selectFrom('voucher_types').select(['id', 'base_type']).where('company_id', '=', companyId).execute());
    const T = (b: string) => types.find((t) => t.base_type === b)!.id;
    const post = async (body: any) => {
      const r = await http(app).post(`${base}/vouchers`).set(bearer(token)).set('Idempotency-Key', randomUUID()).send(body);
      expect(r.status).toBe(201);
    };
    const get = (path: string, tok = token) => http(app).get(`${base}${path}`).set(bearer(tok));
    return { token, base, L, T, post, get };
  };

  const fixture = async () => {
    const t = await setup();
    await t.post({ voucherTypeId: t.T('journal'), date: '2026-07-01', lines: [
      { ledgerId: t.L.mehta, dr: '100000.00', bills: [{ kind: 'new_ref', billName: 'A1', amount: '100000.00' }] },
      { ledgerId: t.L.sales, cr: '100000.00' }] });
    await t.post({ voucherTypeId: t.T('receipt'), date: '2026-08-01', lines: [
      { ledgerId: t.L.bank, dr: '40000.00' },
      { ledgerId: t.L.mehta, cr: '40000.00', bills: [{ kind: 'agst_ref', billName: 'A1', amount: '40000.00' }] }] });
    await t.post({ voucherTypeId: t.T('journal'), date: '2026-11-01', lines: [
      { ledgerId: t.L.mehta, dr: '50000.00', bills: [{ kind: 'new_ref', billName: 'A2', amount: '50000.00' }] },
      { ledgerId: t.L.sales, cr: '50000.00' }] });
    return t;
  };

  it('lists open bills with due date and overdue days', async () => {
    const t = await fixture();
    const r = await t.get(`/ledgers/${t.L.mehta}/open-bills?asOf=2026-11-20`);
    expect(r.status).toBe(200);
    expect(r.body.data).toEqual([
      { billName: 'A1', billDate: '2026-07-01', dueDate: '2026-07-31', pending: { dr: '60000.00', cr: '' }, overdueDays: 112 },
      { billName: 'A2', billDate: '2026-11-01', dueDate: '2026-12-01', pending: { dr: '50000.00', cr: '' }, overdueDays: 0 },
    ]);
    const early = await t.get(`/ledgers/${t.L.mehta}/open-bills?asOf=2026-07-15`);
    expect(early.body.data).toHaveLength(1);
    expect(early.body.data[0].pending.dr).toBe('100000.00');
  });

  it('reports receivables by age; on-account receipt lands in unallocated', async () => {
    const t = await fixture();
    const r = await t.get('/reports/outstanding?side=receivable&asOf=2026-11-20');
    expect(r.status).toBe(200);
    expect(r.body.data.buckets).toEqual({ notDue: '50000.00', d1_30: '0.00', d31_90: '0.00', d90Plus: '60000.00', unallocated: '0.00' });
    expect(r.body.data.total).toBe('110000.00');
    expect(r.body.data.parties).toHaveLength(1);
    expect(r.body.data.parties[0]).toMatchObject({ ledgerId: t.L.mehta, name: 'Mehta', pending: { dr: '110000.00', cr: '' } });
    expect(r.body.data.parties[0].bills.map((b: any) => b.billName)).toEqual(['A1', 'A2']);

    await t.post({ voucherTypeId: t.T('receipt'), date: '2026-11-10', lines: [
      { ledgerId: t.L.bank, dr: '5000.00' }, { ledgerId: t.L.mehta, cr: '5000.00' }] });
    const r2 = await t.get('/reports/outstanding?side=receivable&asOf=2026-11-20');
    expect(r2.body.data.buckets.unallocated).toBe('-5000.00');
    expect(r2.body.data.buckets.d90Plus).toBe('60000.00');
    expect(r2.body.data.total).toBe('105000.00');
  });

  it('reports payables positive for what we owe', async () => {
    const t = await setup();
    await t.post({ voucherTypeId: t.T('journal'), date: '2026-10-01', lines: [
      { ledgerId: t.L.purch, dr: '8000.00' },
      { ledgerId: t.L.vendor, cr: '8000.00', bills: [{ kind: 'new_ref', billName: 'P1', amount: '8000.00' }] }] });
    const r = await t.get('/reports/outstanding?side=payable&asOf=2026-11-20');
    expect(r.body.data.buckets).toEqual({ notDue: '0.00', d1_30: '8000.00', d31_90: '0.00', d90Plus: '0.00', unallocated: '0.00' });
    expect(r.body.data.total).toBe('8000.00');
    expect(r.body.data.parties[0].bills[0]).toMatchObject({ billName: 'P1', dueDate: '2026-10-31', overdueDays: 20, pending: { dr: '', cr: '8000.00' } });
  });

  it('validates side, asOf and ledger id', async () => {
    const t = await fixture();
    const bad = await t.get('/reports/outstanding?side=x');
    expect(bad.status).toBe(400);
    expect(bad.body.error).toMatchObject({ code: 'BAD_REQUEST', field: 'side' });
    const d = await t.get('/reports/outstanding?side=payable&asOf=2026-13-40');
    expect(d.body.error).toMatchObject({ code: 'INVALID_DATE', field: 'asOf' });
    expect((await t.get('/ledgers/nope/open-bills')).status).toBe(404);
    expect((await t.get(`/ledgers/${randomUUID()}/open-bills`)).status).toBe(404);
  });
});
