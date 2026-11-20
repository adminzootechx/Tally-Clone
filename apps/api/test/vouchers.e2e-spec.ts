import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { Kysely, sql } from 'kysely';
import { DB } from '../src/db/database';
import { withOrgTx } from '../src/db/tx';
import { createApp, http } from './helpers';

let n = 0;
const PW = 'correct horse battery';
const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });

describe('vouchers', () => {
  let app: INestApplication;
  let db: Kysely<DB>;
  beforeAll(async () => { app = await createApp(); db = app.get(DB); });
  afterAll(async () => { await app.close(); });

  const setup = async () => {
    const s = await http(app).post('/api/v1/auth/signup')
      .send({ orgName: 'Org', name: 'Own', email: `vp${Date.now()}${n++}@t.test`, password: PW });
    const token = s.body.data.token as string;
    const c = await http(app).post('/api/v1/companies').set(bearer(token)).send({ name: 'Acme', stateCode: '27', booksFrom: '2026-04-01' });
    const companyId = c.body.data.id as string;
    const orgId = (await http(app).get('/api/v1/me').set(bearer(token))).body.data.orgId as string;
    const base = `/api/v1/companies/${companyId}`;
    const groups = (await http(app).get(`${base}/groups`).set(bearer(token))).body.data as any[];
    const mk = async (name: string, group: string, extra: object = {}) =>
      (await http(app).post(`${base}/ledgers`).set(bearer(token)).send({ name, groupId: groups.find((g) => g.name === group).id, ...extra })).body.data.id as string;
    const L = {
      gas: await mk('Gujarat Gas Ltd', 'Sundry Creditors'),
      hdfc: await mk('HDFC', 'Bank Accounts'),
      rent: await mk('Rent', 'Indirect Expenses'),
      vendor: await mk('Vendor Bills', 'Sundry Creditors', { billwise: true, defaultCreditDays: 30 }),
      cust: await mk('Customer', 'Sundry Debtors', { billwise: true }),
    };
    const types = await withOrgTx(db, orgId, (tx) => tx.selectFrom('voucher_types').select(['id', 'base_type']).where('company_id', '=', companyId).execute());
    const T = (b: string) => types.find((t) => t.base_type === b)!.id;
    const post = (body: any, key: string | null = randomUUID(), tok = token) => {
      const r = http(app).post(`${base}/vouchers`).set(bearer(tok));
      return (key ? r.set('Idempotency-Key', key) : r).send(body);
    };
    const put = (id: string, body: any, ver: number | string, tok = token) =>
      http(app).put(`${base}/vouchers/${id}`).set(bearer(tok)).set('If-Match', String(ver)).send(body);
    const pay = (date = '2026-11-05', amt = '64210.00', crAmt = amt) => ({
      voucherTypeId: T('payment'), date,
      lines: [{ ledgerId: L.gas, dr: amt }, { ledgerId: L.hdfc, cr: crAmt }],
    });
    return { token, companyId, orgId, base, L, T, post, put, pay };
  };
  const count = async (t: { orgId: string; companyId: string }) =>
    (await withOrgTx(db, t.orgId, (tx) => sql<{ n: string }>`select count(*) n from vouchers where company_id = ${t.companyId}`.execute(tx))).rows[0].n;

  it('posts a payment, numbers it PY/0001, writes one edit_log row', async () => {
    const t = await setup();
    const r = await t.post(t.pay());
    expect(r.status).toBe(201);
    const v = r.body.data;
    expect(v.number).toBe('PY/0001');
    expect(v.totals).toEqual({ dr: '64210.00', cr: '64210.00' });
    expect(v.lines[0]).toMatchObject({ ledgerName: 'Gujarat Gas Ltd', dr: '64210.00', cr: '' });
    const log = await withOrgTx(db, t.orgId, (tx) => tx.selectFrom('edit_log').select('action').where('entity_id', '=', v.id).execute());
    expect(log).toEqual([{ action: 'create' }]);
    expect((await http(app).get(`${t.base}/vouchers/${v.id}`).set(bearer(t.token))).body.data.number).toBe('PY/0001');
  });

  it('rejects unbalanced with UNBALANCED and leaves nothing behind', async () => {
    const t = await setup();
    const r = await t.post(t.pay('2026-11-05', '100.00', '90.00'));
    expect(r.status).toBe(400);
    expect(r.body.error).toMatchObject({ code: 'UNBALANCED', message: 'Debits and credits differ by ₹10.00.' });
    expect(await count(t)).toBe('0');
  });

  it('requires a UUID Idempotency-Key and replays on the same key', async () => {
    const t = await setup();
    expect((await t.post(t.pay(), null)).body.error.code).toBe('IDEMPOTENCY_KEY_REQUIRED');
    expect((await t.post(t.pay(), 'nope')).body.error.code).toBe('IDEMPOTENCY_KEY_REQUIRED');
    const key = randomUUID();
    const a = await t.post(t.pay(), key);
    const b = await t.post(t.pay(), key);
    expect([a.status, b.status]).toEqual([201, 200]);
    expect(b.body.data.id).toBe(a.body.data.id);
    expect(await count(t)).toBe('1');
  });

  it('enforces the period lock on create and on PUT (old and new date)', async () => {
    const t = await setup();
    const ok = await t.post(t.pay('2026-11-05'));
    await http(app).patch(t.base).set(bearer(t.token)).send({ lockedUntil: '2026-10-31' });
    const r = await t.post(t.pay('2026-10-15'));
    expect(r.body.error).toMatchObject({ code: 'PERIOD_LOCKED', field: 'date',
      message: 'Books are locked up to 31 Oct 2026. Ask an admin to unlock, or use a later date.' });
    const u = await t.put(ok.body.data.id, t.pay('2026-10-30'), 1);
    expect(u.body.error.code).toBe('PERIOD_LOCKED');
    expect((await t.post(t.pay('2026-03-31'))).body.error.code).toBe('DATE_BEFORE_BOOKS');
    expect((await t.post(t.pay('2026-13-45'))).body.error.code).toBe('INVALID_DATE');
  });

  it('applies type rules and ledger/line checks', async () => {
    const t = await setup();
    const r = await t.post({ voucherTypeId: t.T('contra'), date: '2026-11-05',
      lines: [{ ledgerId: t.L.rent, dr: '5.00' }, { ledgerId: t.L.hdfc, cr: '5.00' }] });
    expect(r.body.error).toMatchObject({ code: 'VOUCHER_TYPE_RULE', message: 'A contra voucher can only move money between cash and bank accounts.' });
    const p = await t.post({ voucherTypeId: t.T('payment'), date: '2026-11-05',
      lines: [{ ledgerId: t.L.rent, dr: '5.00' }, { ledgerId: t.L.gas, cr: '5.00' }] });
    expect(p.body.error.code).toBe('VOUCHER_TYPE_RULE');
    const s = await t.post({ voucherTypeId: t.T('sales'), date: '2026-11-05',
      lines: [{ ledgerId: t.L.cust, dr: '5.00' }, { ledgerId: t.L.rent, cr: '5.00' }] });
    expect(s.body.error.code).toBe('INVOICE_MODE_NOT_AVAILABLE');
    const l = await t.post({ voucherTypeId: t.T('journal'), date: '2026-11-05',
      lines: [{ ledgerId: randomUUID(), dr: '5.00' }, { ledgerId: t.L.rent, cr: '5.00' }] });
    expect(l.status).toBe(404);
    expect(l.body.error).toMatchObject({ code: 'LEDGER_NOT_FOUND', field: 'lines[0].ledgerId' });
    const one = await t.post({ voucherTypeId: t.T('journal'), date: '2026-11-05', lines: [{ ledgerId: t.L.rent, dr: '5.00' }] });
    expect(one.body.error.code).toBe('TOO_FEW_LINES');
  });

  it('validates bills: not found, mismatch, not allowed; settles via agst_ref', async () => {
    const t = await setup();
    const rc = await t.post({ voucherTypeId: t.T('receipt'), date: '2026-11-05', lines: [
      { ledgerId: t.L.hdfc, dr: '10.00' }, { ledgerId: t.L.cust, cr: '10.00', bills: [{ kind: 'agst_ref', billName: 'NOPE', amount: '10.00' }] }] });
    expect(rc.body.error).toMatchObject({ code: 'BILL_NOT_FOUND', field: 'lines[1].bills[0].billName' });
    const jv = (bills: any, ledger = t.L.vendor) => t.post({ voucherTypeId: t.T('journal'), date: '2026-11-05', lines: [
      { ledgerId: t.L.rent, dr: '150000.00' }, { ledgerId: ledger, cr: '150000.00', bills }] });
    const mm = await jv([{ kind: 'new_ref', billName: 'B1', amount: '100000.00' }]);
    expect(mm.body.error).toMatchObject({ code: 'BILL_ALLOC_MISMATCH', field: 'lines[1].bills',
      message: 'Bill amounts add up to ₹1,00,000.00, but the line is ₹1,50,000.00.' });
    expect((await jv([{ kind: 'new_ref', billName: 'B1', amount: '150000.00' }], t.L.gas)).body.error.code).toBe('BILLS_NOT_ALLOWED');
    const ok = await jv([{ kind: 'new_ref', billName: 'B1', amount: '150000.00' }]);
    expect(ok.status).toBe(201);
    expect(ok.body.data.lines[1].bills).toEqual([{ kind: 'new_ref', billName: 'B1', dueDate: '2026-12-05', amount: '150000.00' }]);
    const settle = (amt: string) => t.post({ voucherTypeId: t.T('payment'), date: '2026-11-06', lines: [
      { ledgerId: t.L.vendor, dr: amt, bills: [{ kind: 'agst_ref', billName: 'B1', amount: amt }] }, { ledgerId: t.L.hdfc, cr: amt }] });
    expect((await settle('150000.00')).status).toBe(201);
    expect((await settle('1.00')).body.error.code).toBe('BILL_NOT_FOUND');
    // billwise line with no bills gets an on_account allocation
    const oa = await t.post({ voucherTypeId: t.T('receipt'), date: '2026-11-07', lines: [
      { ledgerId: t.L.hdfc, dr: '7.00' }, { ledgerId: t.L.cust, cr: '7.00' }] });
    expect(oa.body.data.lines[1].bills).toMatchObject([{ kind: 'on_account', amount: '7.00' }]);
  });

  it('alters with If-Match, bumps version, logs before/after; stale is 409', async () => {
    const t = await setup();
    const v = (await t.post(t.pay())).body.data;
    const u = await t.put(v.id, t.pay('2026-11-08', '70.00'), v.version);
    expect(u.status).toBe(200);
    expect(u.body.data).toMatchObject({ version: 2, number: 'PY/0001', date: '2026-11-08', totals: { dr: '70.00', cr: '70.00' } });
    const stale = await t.put(v.id, t.pay(), 1);
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe('VERSION_CONFLICT');
    const log = await withOrgTx(db, t.orgId, (tx) => tx.selectFrom('edit_log').select('action').where('entity_id', '=', v.id).orderBy('at').execute());
    expect(log.map((l) => l.action)).toEqual(['create', 'alter']);
    expect((await t.put(v.id, t.pay('2027-04-02'), 2)).body.error.code).toBe('FY_CHANGE');
  });

  it('data_entry may alter only own vouchers', async () => {
    const t = await setup();
    const email = `de${Date.now()}${n++}@t.test`;
    await http(app).post(`${t.base}/members`).set(bearer(t.token)).send({ email, name: 'DE', role: 'data_entry', password: PW });
    const de = (await http(app).post('/api/v1/auth/login').send({ email, password: PW })).body.data.token;
    const owners = (await t.post(t.pay())).body.data;
    const mine = (await t.post(t.pay(), randomUUID(), de)).body.data;
    expect((await t.put(owners.id, t.pay('2026-11-09'), 1, de)).status).toBe(403);
    expect((await t.put(mine.id, t.pay('2026-11-09'), 1, de)).status).toBe(200);
  });

  it('cancels, keeps the voucher readable, blocks further change; lists with cursor', async () => {
    const t = await setup();
    const v = (await t.post(t.pay('2026-11-05'))).body.data;
    await t.post(t.pay('2026-11-06'));
    const c = await http(app).post(`${t.base}/vouchers/${v.id}/cancel`).set(bearer(t.token));
    expect(c.status).toBe(200);
    expect(c.body.data).toMatchObject({ status: 'cancelled', version: 2 });
    expect((await http(app).get(`${t.base}/vouchers/${v.id}`).set(bearer(t.token))).body.data.status).toBe('cancelled');
    expect((await t.put(v.id, t.pay(), 2)).body.error.code).toBe('VOUCHER_CANCELLED');
    expect((await http(app).post(`${t.base}/vouchers/${v.id}/cancel`).set(bearer(t.token))).status).toBe(409);
    const p1 = await http(app).get(`${t.base}/vouchers?limit=1&sort=date`).set(bearer(t.token));
    expect(p1.body.data).toHaveLength(1);
    expect(p1.body.data[0]).toMatchObject({ number: 'PY/0001', typeName: 'Payment', baseType: 'payment', status: 'cancelled',
      party: 'Gujarat Gas Ltd', enteredBy: 'Own', amount: '64210.00' });
    const p2 = await http(app).get(`${t.base}/vouchers?limit=1&sort=date&cursor=${p1.body.meta.nextCursor}`).set(bearer(t.token));
    expect(p2.body.data[0].number).toBe('PY/0002');
    expect(p2.body.meta.nextCursor).toBeFalsy();
  });

  it('gives parallel posts distinct consecutive numbers', async () => {
    const t = await setup();
    const rs = await Promise.all([t.post(t.pay()), t.post(t.pay())]);
    expect(rs.map((r) => r.status)).toEqual([201, 201]);
    expect(rs.map((r) => r.body.data.number).sort()).toEqual(['PY/0001', 'PY/0002']);
  });

  it('rejects negative sides, tolerates a zero blank side', async () => {
    const t = await setup();
    const mk = (dr: any, cr: any) => t.post({ voucherTypeId: t.T('payment'), date: '2026-11-05', lines: [
      { ledgerId: t.L.gas, dr, cr: '' }, { ledgerId: t.L.hdfc, dr: '0.00', cr }] });
    const neg = await mk('-500.00', '500.00');
    expect(neg.body.error).toMatchObject({ code: 'INVALID_AMOUNT', message: 'Enter an amount like 1234.50.', field: 'lines[0].dr' });
    expect((await mk('500.00', '500.00')).status).toBe(201);
    const both = await t.post({ voucherTypeId: t.T('payment'), date: '2026-11-05', lines: [
      { ledgerId: t.L.gas, dr: '5.00', cr: '5.00' }, { ledgerId: t.L.hdfc, cr: '5.00' }] });
    expect(both.body.error.code).toBe('INVALID_AMOUNT');
  });

  it('agst_ref must settle: partial ok, over-settle and split over-settle rejected', async () => {
    const t = await setup();
    await t.post({ voucherTypeId: t.T('journal'), date: '2026-11-05', lines: [
      { ledgerId: t.L.rent, dr: '100000.00' }, { ledgerId: t.L.vendor, cr: '100000.00', bills: [{ kind: 'new_ref', billName: 'B9', amount: '100000.00' }] }] });
    const pay = (...amts: string[]) => {
      const tot = amts.reduce((a, x) => a + Number(x), 0).toFixed(2);
      return t.post({ voucherTypeId: t.T('payment'), date: '2026-11-06', lines: [
        { ledgerId: t.L.vendor, dr: tot, bills: amts.map((amount) => ({ kind: 'agst_ref', billName: 'B9', amount })) }, { ledgerId: t.L.hdfc, cr: tot }] });
    };
    expect((await pay('40000.00')).status).toBe(201);
    const over = await pay('150000.00');
    expect(over.body.error).toMatchObject({ code: 'BILL_OVER_SETTLED', field: 'lines[0].bills[0].amount' });
    const split = await pay('35000.00', '35000.00');
    expect(split.body.error).toMatchObject({ code: 'BILL_OVER_SETTLED', field: 'lines[0].bills[1].amount',
      message: 'Bill B9 has only ₹60,000.00 pending.' });
    expect((await pay('30000.00', '30000.00')).status).toBe(201);
  });

  it('checks the OLD date lock on PUT and the lock on cancel', async () => {
    const t = await setup();
    const a = (await t.post(t.pay('2026-10-15'))).body.data;
    const b = (await t.post(t.pay('2026-10-20'))).body.data;
    await http(app).patch(t.base).set(bearer(t.token)).send({ lockedUntil: '2026-10-31' });
    expect((await t.put(a.id, t.pay('2026-11-10'), 1)).body.error.code).toBe('PERIOD_LOCKED');
    const c = await http(app).post(`${t.base}/vouchers/${b.id}/cancel`).set(bearer(t.token));
    expect(c.body.error.code).toBe('PERIOD_LOCKED');
  });

  it('manual numbering: required and unique', async () => {
    const t = await setup();
    const vt = await withOrgTx(db, t.orgId, (tx) => tx.insertInto('voucher_types').values({
      org_id: t.orgId, company_id: t.companyId, base_type: 'journal', name: 'Manual JV', prefix: 'MJ', numbering: 'manual',
    } as any).returning('id').executeTakeFirstOrThrow());
    const mk = (number?: string) => t.post({ voucherTypeId: vt.id, date: '2026-11-05', number, lines: [
      { ledgerId: t.L.rent, dr: '5.00' }, { ledgerId: t.L.gas, cr: '5.00' }] });
    expect((await mk()).body.error).toMatchObject({ code: 'NUMBER_REQUIRED', field: 'number' });
    expect((await mk('X-1')).body.data.number).toBe('X-1');
    expect((await mk('X-1')).body.error).toMatchObject({ code: 'NUMBER_TAKEN', field: 'number' });
  });

  it('viewer cannot PUT', async () => {
    const t = await setup();
    const email = `vw${Date.now()}${n++}@t.test`;
    await http(app).post(`${t.base}/members`).set(bearer(t.token)).send({ email, name: 'V', role: 'viewer', password: PW });
    const vw = (await http(app).post('/api/v1/auth/login').send({ email, password: PW })).body.data.token;
    const v = (await t.post(t.pay())).body.data;
    expect((await t.put(v.id, t.pay(), 1, vw)).status).toBe(403);
  });
});
