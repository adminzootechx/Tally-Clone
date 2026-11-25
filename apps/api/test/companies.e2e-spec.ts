import { INestApplication } from '@nestjs/common';
import { Kysely, PostgresDialect, sql } from 'kysely';
import { Pool } from 'pg';
import type { DB as Schema } from '../src/db/schema';
import { createApp, http } from './helpers';

const mkdb = (url?: string) => new Kysely<Schema>({ dialect: new PostgresDialect({ pool: new Pool({ connectionString: url }) }) });
const admin = mkdb(process.env.DATABASE_URL_MIGRATOR);
const appdb = mkdb(process.env.DATABASE_URL);
let n = 0;
const PW = 'correct horse battery';
const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });

describe('companies', () => {
  let app: INestApplication;
  beforeAll(async () => { app = await createApp(); });
  afterAll(async () => { await app.close(); await admin.destroy(); await appdb.destroy(); });

  const signup = async () => {
    const r = await http(app).post('/api/v1/auth/signup')
      .send({ orgName: 'Org', name: 'Own', email: `c${Date.now()}${n++}@t.test`, password: PW });
    return r.body.data.token as string;
  };
  const create = async (o: object = {}) => {
    const token = await signup();
    const res = await http(app).post('/api/v1/companies').set(bearer(token))
      .send({ name: 'Acme', stateCode: '27', booksFrom: '2026-04-01', ...o });
    return { token, res, id: res.body.data?.id as string };
  };
  const member = async (owner: { token: string; id: string }, role: string) => {
    const email = `m${Date.now()}${n++}@t.test`;
    await http(app).post(`/api/v1/companies/${owner.id}/members`).set(bearer(owner.token)).send({ email, name: 'M', role, password: PW });
    return (await http(app).post('/api/v1/auth/login').send({ email, password: PW })).body.data.token as string;
  };

  it('creates company with seeded chart, ledgers, voucher types and owner membership', async () => {
    const { token, res, id } = await create();
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ name: 'Acme', stateCode: '27', booksFrom: '2026-04-01', fyStartMonth: 4, lockedUntil: null });
    const groups = await admin.selectFrom('groups').selectAll().where('company_id', '=', id).execute();
    expect(groups).toHaveLength(28);
    const by = (nm: string) => groups.find((g) => g.name === nm)!;
    expect(by('Sundry Debtors')).toMatchObject({ nature: 'asset', behaves_as: 'sundry_debtor', is_system: true });
    expect(by('Sundry Debtors').parent_id).toBe(by('Current Assets').id);
    expect(by('Sales Accounts').affects_gross_profit).toBe(true);
    expect(by('Indirect Expenses').affects_gross_profit).toBe(false);
    const vts = await admin.selectFrom('voucher_types').select(['base_type', 'prefix', 'numbering']).where('company_id', '=', id).execute();
    expect(vts).toHaveLength(8);
    expect(vts.find((v) => v.base_type === 'credit_note')).toMatchObject({ prefix: 'CN', numbering: 'auto' });
    const ledgers = await admin.selectFrom('ledgers').select(['name', 'is_system']).where('company_id', '=', id).orderBy('name').execute();
    expect(ledgers).toEqual([
      { name: 'Cash', is_system: false }, { name: 'Profit & Loss A/c', is_system: true }, { name: 'Round Off', is_system: false }, { name: 'TDS Payable', is_system: false },
    ]);
    const me = await http(app).get('/api/v1/me').set(bearer(token));
    expect(me.body.data.companies).toMatchObject([{ id, name: 'Acme', role: 'owner' }]);
    expect((await http(app).get(`/api/v1/companies/${id}`).set(bearer(token))).body.data.id).toBe(id);
    expect(await admin.selectFrom('edit_log').select('action').where('company_id', '=', id).where('entity', '=', 'company').execute())
      .toEqual([{ action: 'create' }]);
  });

  it('validates input and requires an org owner', async () => {
    const token = await signup();
    const post = (o: object) => http(app).post('/api/v1/companies').set(bearer(token)).send({ name: 'A', stateCode: '27', booksFrom: '2026-04-01', ...o });
    expect((await post({ stateCode: '99' })).body.error).toMatchObject({ code: 'INVALID_STATE', field: 'stateCode' });
    expect((await post({ stateCode: '7' })).body.error.code).toBe('INVALID_STATE');
    expect((await post({ name: '' })).status).toBe(400);
    expect((await post({ name: 'x'.repeat(201) })).status).toBe(400);
    expect((await post({ booksFrom: '2026-13-40' })).body.error.code).toBe('INVALID_DATE');
    expect((await post({ fyStartMonth: 13 })).status).toBe(400);
    const owner = await create();
    const t2 = await member(owner, 'admin');
    const r = await http(app).post('/api/v1/companies').set(bearer(t2)).send({ name: 'A', stateCode: '27', booksFrom: '2026-04-01' });
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe('FORBIDDEN');
  });

  it('PATCH lockedUntil logs one alter row; moving earlier needs owner; bad date 400', async () => {
    const o = await create();
    const url = `/api/v1/companies/${o.id}`;
    const p = (b: object, t = o.token) => http(app).patch(url).set(bearer(t)).send(b);
    const r = await p({ lockedUntil: '2026-06-30' });
    expect(r.status).toBe(200);
    expect(r.body.data.lockedUntil).toBe('2026-06-30');
    const rows = await admin.selectFrom('edit_log').selectAll().where('company_id', '=', o.id).where('action', '=', 'alter').execute();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ entity: 'company', entity_id: o.id });
    expect((await p({ lockedUntil: '2026-13-01' })).body.error).toMatchObject({ code: 'INVALID_DATE', field: 'lockedUntil' });
    expect((await p({ lockedUntil: '2026-03-31' })).status).toBe(200);
    expect((await p({ lockedUntil: null })).body.data.lockedUntil).toBeNull();
    await p({ lockedUntil: '2026-06-30' });
    const at = await member(o, 'admin');
    expect((await p({ lockedUntil: '2026-07-31' }, at)).status).toBe(200);
    expect((await p({ lockedUntil: '2026-01-01' }, at)).status).toBe(403);
    expect((await p({ lockedUntil: null }, at)).status).toBe(403);
    expect((await p({ name: 'Renamed' }, at)).body.data.name).toBe('Renamed');
  });

  it('edit-log endpoint requires editlog.view and lists entries', async () => {
    const o = await create();
    const r = await http(app).get(`/api/v1/companies/${o.id}/edit-log?entity=company&limit=5`).set(bearer(o.token));
    expect(r.status).toBe(200);
    expect(r.body.data).toHaveLength(1);
    const vt = await member(o, 'viewer');
    expect((await http(app).get(`/api/v1/companies/${o.id}/edit-log`).set(bearer(vt))).status).toBe(403);
  });

  it('edit-log rejects a non-UUID entityId with 400', async () => {
    const o = await create();
    const r = await http(app).get(`/api/v1/companies/${o.id}/edit-log?entityId=nope`).set(bearer(o.token));
    expect(r.status).toBe(400);
    expect(r.body.error).toMatchObject({ code: 'BAD_REQUEST', field: 'entityId' });
  });

  it('member create / role change / remove are logged, without password data', async () => {
    const o = await create();
    const email = `lg${Date.now()}${n++}@t.test`;
    const base = `/api/v1/companies/${o.id}`;
    const uid = (await http(app).post(`${base}/members`).set(bearer(o.token)).send({ email, name: 'M', role: 'viewer', password: PW })).body.data.userId;
    await http(app).patch(`${base}/members/${uid}`).set(bearer(o.token)).send({ role: 'accountant' });
    await http(app).delete(`${base}/members/${uid}`).set(bearer(o.token));
    const log = (await http(app).get(`${base}/edit-log?entity=membership&entityId=${uid}`).set(bearer(o.token))).body.data;
    expect(log.map((l: any) => l.action).sort()).toEqual(['alter', 'create', 'delete']);
    expect(JSON.stringify(log)).not.toMatch(/password/i);
    expect(log.find((l: any) => l.action === 'alter')).toMatchObject({ before: { role: 'viewer' }, after: { role: 'accountant' } });
  });

  it('a member of company 1 only gets 404 on company 2 of the same org', async () => {
    const o = await create();
    const c2 = (await http(app).post('/api/v1/companies').set(bearer(o.token)).send({ name: 'Second', stateCode: '27', booksFrom: '2026-04-01' })).body.data.id;
    const tok = await member(o, 'accountant');
    expect((await http(app).get(`/api/v1/companies/${o.id}/groups`).set(bearer(tok))).status).toBe(200);
    expect((await http(app).get(`/api/v1/companies/${c2}/groups`).set(bearer(tok))).status).toBe(404);
    expect((await http(app).get(`/api/v1/companies/${c2}/reports/trial-balance`).set(bearer(tok))).status).toBe(404);
  });

  it('bahi_app cannot update or delete edit_log', async () => {
    const { id } = await create();
    const org = (await admin.selectFrom('companies').select('org_id').where('id', '=', id).executeTakeFirstOrThrow()).org_id;
    for (const q of [sql`update edit_log set action = 'x'`, sql`delete from edit_log`]) {
      await expect(appdb.transaction().execute(async (tx) => {
        await sql`select set_config('app.org_id', ${org}, true)`.execute(tx);
        await q.execute(tx);
      })).rejects.toThrow(/permission denied/);
    }
  });
});
