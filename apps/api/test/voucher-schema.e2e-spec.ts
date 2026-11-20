import { INestApplication } from '@nestjs/common';
import { Kysely, sql, Transaction } from 'kysely';
import { DB } from '../src/db/database';
import { withOrgTx } from '../src/db/tx';
import { nextNumber } from '../src/vouchers/numbering';
import { createApp, http } from './helpers';

let n = 0;
const PW = 'correct horse battery';
const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });

describe('voucher schema', () => {
  let app: INestApplication;
  let db: Kysely<DB>;
  beforeAll(async () => { app = await createApp(); db = app.get(DB); });
  afterAll(async () => { await app.close(); });

  const setup = async () => {
    const s = await http(app).post('/api/v1/auth/signup')
      .send({ orgName: 'Org', name: 'Own', email: `vs${Date.now()}${n++}@t.test`, password: PW });
    const token = s.body.data.token as string;
    const c = await http(app).post('/api/v1/companies').set(bearer(token)).send({ name: 'Acme', stateCode: '27', booksFrom: '2026-04-01' });
    const companyId = c.body.data.id as string;
    const orgId = (await http(app).get('/api/v1/me').set(bearer(token))).body.data.orgId as string;
    return { token, companyId, orgId };
  };
  const fixture = async () => {
    const s = await setup();
    const base = `/api/v1/companies/${s.companyId}`;
    const mk = async (name: string, group: string) => {
      const groups = (await http(app).get(`${base}/groups`).set(bearer(s.token))).body.data as any[];
      const r = await http(app).post(`${base}/ledgers`).set(bearer(s.token)).send({ name, groupId: groups.find((g) => g.name === group).id });
      return r.body.data.id as string;
    };
    const a = await mk('Cash X', 'Cash-in-Hand');
    const b = await mk('Rent X', 'Indirect Expenses');
    const vt = await withOrgTx(db, s.orgId!, (tx) =>
      tx.selectFrom('voucher_types').select('id').where('company_id', '=', s.companyId).where('base_type', '=', 'payment').executeTakeFirstOrThrow());
    return { ...s, a, b, vtId: vt.id };
  };

  const insertVoucher = async (tx: Transaction<DB>, f: any, amounts: Array<[string, string]>, number = 'PY/0001', date = '2026-05-01') => {
    const v = await sql<{ id: string }>`insert into vouchers (org_id, company_id, voucher_type_id, number, fy, date, mode, status, source)
      values (${f.orgId}, ${f.companyId}, ${f.vtId}, ${number}, '2026-27', ${date}, 'accounting', 'active', 'ui') returning id`.execute(tx);
    const id = v.rows[0].id;
    let i = 1;
    for (const [ledger, amt] of amounts) {
      await sql`insert into voucher_entries (org_id, company_id, voucher_id, line_no, ledger_id, amount)
        values (${f.orgId}, ${f.companyId}, ${id}, ${i++}, ${ledger}, ${amt})`.execute(tx);
    }
    return id;
  };

  it('rejects an unbalanced voucher at commit', async () => {
    const f = await fixture();
    await expect(withOrgTx(db, f.orgId!, (tx) => insertVoucher(tx, f, [[f.a, '100.00'], [f.b, '-90.00']])))
      .rejects.toThrow(/^UNBALANCED:10\.00/);
  });

  it('leaves no rows behind after an UNBALANCED rejection', async () => {
    const f = await fixture();
    await withOrgTx(db, f.orgId!, (tx) => insertVoucher(tx, f, [[f.a, '100.00'], [f.b, '-90.00']], 'PY/9999')).catch(() => null);
    const left = await withOrgTx(db, f.orgId!, (tx) => tx.selectFrom('vouchers').select('id').where('company_id', '=', f.companyId).execute());
    expect(left).toHaveLength(0);
    const ents = await withOrgTx(db, f.orgId!, (tx) => tx.selectFrom('voucher_entries').select('id').where('company_id', '=', f.companyId).execute());
    expect(ents).toHaveLength(0);
  });

  it('forbids moving an entry to another voucher', async () => {
    const f = await fixture();
    await expect(withOrgTx(db, f.orgId!, async (tx) => {
      await insertVoucher(tx, f, [[f.a, '100.00'], [f.b, '-100.00']], 'PY/0001');
      const v2 = await insertVoucher(tx, f, [[f.a, '5.00'], [f.b, '-5.00']], 'PY/0002');
      await sql`update voucher_entries set voucher_id = ${v2} where voucher_id <> ${v2} and ledger_id = ${f.a}`.execute(tx);
    })).rejects.toThrow(/ENTRY_VOUCHER_IMMUTABLE/);
  });

  it('refuses to commit without org context', async () => {
    const f = await fixture();
    await expect(withOrgTx(db, f.orgId!, async (tx) => {
      await insertVoucher(tx, f, [[f.a, '100.00'], [f.b, '-90.00']]);
      await sql`select set_config('app.org_id', '', true)`.execute(tx);
    })).rejects.toThrow(/NO_ORG_CONTEXT/);
  });

  it('rejects an entry pointing at a ledger of another company in the same org', async () => {
    const f = await fixture();
    const c2 = await http(app).post('/api/v1/companies').set(bearer(f.token)).send({ name: 'Other', stateCode: '27', booksFrom: '2026-04-01' });
    const b2 = `/api/v1/companies/${c2.body.data.id}`;
    const g2 = (await http(app).get(`${b2}/groups`).set(bearer(f.token))).body.data[0].id;
    const foreign = (await http(app).post(`${b2}/ledgers`).set(bearer(f.token)).send({ name: 'Foreign', groupId: g2 })).body.data.id;
    await expect(withOrgTx(db, f.orgId!, (tx) => insertVoucher(tx, f, [[f.a, '100.00'], [foreign, '-100.00']])))
      .rejects.toThrow(/foreign key/);
  });

  it('rejects a single-entry voucher and an entry-less voucher', async () => {
    const f = await fixture();
    await expect(withOrgTx(db, f.orgId!, (tx) => insertVoucher(tx, f, [[f.a, '100.00']]))).rejects.toThrow(/TOO_FEW_LINES/);
    await expect(withOrgTx(db, f.orgId!, (tx) => insertVoucher(tx, f, []))).rejects.toThrow(/TOO_FEW_LINES/);
  });

  it('commits a balanced voucher', async () => {
    const f = await fixture();
    const id = await withOrgTx(db, f.orgId!, (tx) => insertVoucher(tx, f, [[f.a, '100.00'], [f.b, '-100.00']]));
    expect(id).toBeTruthy();
  });

  it('numbers 20 parallel transactions gap-free', async () => {
    const f = await fixture();
    const got = await Promise.all(Array.from({ length: 20 }, () =>
      withOrgTx(db, f.orgId!, (tx) => nextNumber(tx, { orgId: f.orgId!, companyId: f.companyId, voucherTypeId: f.vtId, fy: '2026-27', prefix: 'PY' }))));
    const want = Array.from({ length: 20 }, (_, i) => `PY/${String(i + 1).padStart(4, '0')}`);
    expect([...got].sort()).toEqual(want);
  });

  it('ledger balance includes active vouchers up to asOf; delete is blocked once used', async () => {
    const f = await fixture();
    const base = `/api/v1/companies/${f.companyId}`;
    await withOrgTx(db, f.orgId!, async (tx) => {
      await insertVoucher(tx, f, [[f.a, '100.00'], [f.b, '-100.00']], 'PY/0001', '2026-05-01');
      await insertVoucher(tx, f, [[f.a, '40.00'], [f.b, '-40.00']], 'PY/0002', '2026-06-01');
      const cancelled = await insertVoucher(tx, f, [[f.a, '7.00'], [f.b, '-7.00']], 'PY/0003', '2026-05-02');
      await sql`update vouchers set status='cancelled' where id=${cancelled}`.execute(tx);
    });
    const { ledgerBalance } = await import('../src/masters/ledgers.service');
    const bal = (asOf: string) => withOrgTx(db, f.orgId!, (tx) => ledgerBalance(tx, f.a, asOf));
    expect((await bal('2026-05-31')).toFixed(2)).toBe('100.00');
    expect((await bal('2026-06-30')).toFixed(2)).toBe('140.00');
    const r = await http(app).delete(`${base}/ledgers/${f.a}`).set(bearer(f.token));
    expect(r.status).toBe(409);
    expect(r.body.error).toMatchObject({ code: 'LEDGER_IN_USE', message: 'This ledger has vouchers. Mark it inactive instead.' });
  });
});
