import { INestApplication } from '@nestjs/common';
import { Kysely, PostgresDialect } from 'kysely';
import { Pool } from 'pg';
import type { DB as Schema } from '../src/db/schema';
import { hashToken } from '../src/auth/session.guard';
import { createApp, http } from './helpers';

const admin = new Kysely<Schema>({
  dialect: new PostgresDialect({ pool: new Pool({ connectionString: process.env.DATABASE_URL_MIGRATOR }) }),
});
let n = 0;
const uniq = () => `u${Date.now()}${n++}@t.test`;
const PW = 'correct horse battery';

describe('auth', () => {
  let app: INestApplication;
  beforeAll(async () => { app = await createApp(); });
  afterAll(async () => { await app.close(); await admin.destroy(); });

  const signup = async (email = uniq()) => {
    const r = await http(app).post('/api/v1/auth/signup').send({ orgName: 'Org', name: 'Own', email, password: PW });
    return { email, res: r, token: r.body.data?.token as string };
  };
  const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });
  /** Signup + a company where the signer-up is `role`. Direct SQL until Task 5 ships POST /companies. */
  const withCompany = async (role = 'owner') => {
    const s = await signup();
    const me = (await http(app).get('/api/v1/me').set(bearer(s.token))).body.data;
    const co = await admin.insertInto('companies').values({ org_id: me.orgId, name: 'Co' }).returning('id').executeTakeFirstOrThrow();
    await admin.insertInto('memberships').values({ org_id: me.orgId, user_id: me.id, company_id: co.id, role: role as any }).execute();
    return { ...s, me, companyId: co.id };
  };

  it('signup then /me shows org and no companies', async () => {
    const { res, token, email } = await signup();
    expect(res.status).toBe(201);
    const me = await http(app).get('/api/v1/me').set(bearer(token));
    expect(me.status).toBe(200);
    expect(me.body.data).toMatchObject({ name: 'Own', email, companies: [] });
    expect(me.body.data.orgId).toMatch(/^[0-9a-f-]{36}$/);
    expect(JSON.stringify(me.body)).not.toMatch(/password/);
  });

  it('/me lists company with role and permissions', async () => {
    const c = await withCompany('viewer');
    const me = await http(app).get('/api/v1/me').set(bearer(c.token));
    expect(me.body.data.companies).toEqual([
      { id: c.companyId, name: 'Co', role: 'viewer', permissions: ['dashboard.view', 'report.view'] },
    ]);
  });

  it('duplicate email -> 409 EMAIL_TAKEN', async () => {
    const { email } = await signup();
    const r = await http(app).post('/api/v1/auth/signup').send({ orgName: 'O', name: 'n', email: email.toUpperCase(), password: PW });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('EMAIL_TAKEN');
  });

  it('short password -> WEAK_PASSWORD', async () => {
    const r = await http(app).post('/api/v1/auth/signup').send({ orgName: 'O', name: 'n', email: uniq(), password: 'short' });
    expect(r.status).toBe(400);
    expect(r.body.error).toMatchObject({ code: 'WEAK_PASSWORD', message: 'Use at least 10 characters.' });
  });

  it('login ok; wrong password and unknown email give identical 401 INVALID_LOGIN', async () => {
    const { email } = await signup();
    const ok = await http(app).post('/api/v1/auth/login').send({ email, password: PW });
    expect(ok.status).toBe(201);
    expect(ok.body.data.token).toBeTruthy();
    const bad = await http(app).post('/api/v1/auth/login').send({ email, password: 'wrong password!!' });
    const unk = await http(app).post('/api/v1/auth/login').send({ email: uniq(), password: PW });
    for (const r of [bad, unk]) {
      expect(r.status).toBe(401);
      expect(r.body).toEqual({ error: { code: 'INVALID_LOGIN', message: 'Email or password is wrong.' } });
    }
  });

  it('no/invalid token -> 401 UNAUTHENTICATED; expired session too; logout kills session', async () => {
    const none = await http(app).get('/api/v1/me');
    expect(none.status).toBe(401);
    expect(none.body.error).toMatchObject({ code: 'UNAUTHENTICATED', message: 'Please sign in again.' });
    expect((await http(app).get('/api/v1/me').set(bearer('nope'))).status).toBe(401);

    const { token } = await signup();
    await admin.updateTable('sessions').set({ expires_at: new Date(Date.now() - 1000) }).where('token_hash', '=', hashToken(token)).execute();
    const exp = await http(app).get('/api/v1/me').set(bearer(token));
    expect(exp.status).toBe(401);
    expect(exp.body.error.code).toBe('UNAUTHENTICATED');

    const t2 = (await signup()).token;
    expect((await http(app).post('/api/v1/auth/logout').set(bearer(t2))).status).toBe(204);
    expect((await http(app).get('/api/v1/me').set(bearer(t2))).status).toBe(401);
  });

  it('inactive user: existing token -> 401, login -> INVALID_LOGIN', async () => {
    const { email, token } = await signup();
    expect((await http(app).get('/api/v1/me').set(bearer(token))).status).toBe(200);
    await admin.updateTable('users').set({ status: 'disabled' }).where('email', '=', email).execute();
    expect((await http(app).get('/api/v1/me').set(bearer(token))).status).toBe(401);
    const r = await http(app).post('/api/v1/auth/login').send({ email, password: PW });
    expect(r.body.error.code).toBe('INVALID_LOGIN');
  });

  it('validates email and lengths at the boundary', async () => {
    const post = (o: object) => http(app).post('/api/v1/auth/signup').send({ orgName: 'O', name: 'n', email: uniq(), password: PW, ...o });
    const bad = await post({ email: 'nope' });
    expect(bad.status).toBe(400);
    expect(bad.body.error).toMatchObject({ code: 'INVALID_EMAIL', message: 'Enter a valid email address.', field: 'email' });
    expect((await post({ name: 'x'.repeat(201) })).body.error.field).toBe('name');
    expect((await post({ orgName: 'x'.repeat(201) })).body.error.field).toBe('orgName');
    expect((await post({ email: 'x'.repeat(250) + '@a.co' })).body.error.field).toBe('email');
    expect((await post({ password: 'x'.repeat(1025) })).body.error.field).toBe('password');
  });

  it('health stays public', async () => {
    expect((await http(app).get('/api/v1/health')).status).toBe(200);
  });

  describe('members', () => {
    const body = (o = {}) => ({ email: uniq(), name: 'M', role: 'viewer', password: PW, ...o });

    it('viewer gets 403 on POST members', async () => {
      const c = await withCompany('viewer');
      const r = await http(app).post(`/api/v1/companies/${c.companyId}/members`).set(bearer(c.token)).send(body());
      expect(r.status).toBe(403);
      expect(r.body.error).toMatchObject({ code: 'FORBIDDEN', message: "You don't have access to do this." });
    });

    it("other org's user gets 404 on GET members", async () => {
      const a = await withCompany();
      const b = await signup();
      const r = await http(app).get(`/api/v1/companies/${a.companyId}/members`).set(bearer(b.token));
      expect(r.status).toBe(404);
      expect(r.body.error.code).toBe('NOT_FOUND');
      const junk = await http(app).get('/api/v1/companies/not-a-uuid/members').set(bearer(b.token));
      expect(junk.status).toBe(404);
    });

    it('owner creates, lists, patches, deletes members; new member can log in', async () => {
      const c = await withCompany();
      const base = `/api/v1/companies/${c.companyId}/members`;
      const b = body({ role: 'accountant' });
      const created = await http(app).post(base).set(bearer(c.token)).send(b);
      expect(created.status).toBe(201);
      expect(JSON.stringify(created.body)).not.toMatch(/password/);
      const uid = created.body.data.userId;
      expect((await http(app).post('/api/v1/auth/login').send({ email: b.email, password: PW })).status).toBe(201);

      const list = await http(app).get(base).set(bearer(c.token));
      expect(list.body.data.map((m: any) => m.role).sort()).toEqual(['accountant', 'owner']);
      expect(JSON.stringify(list.body)).not.toMatch(/password/);

      const dup = await http(app).post(base).set(bearer(c.token)).send(b);
      expect(dup.status).toBe(409);

      expect((await http(app).patch(`${base}/${uid}`).set(bearer(c.token)).send({ role: 'viewer' })).status).toBe(200);
      expect((await http(app).delete(`${base}/${uid}`).set(bearer(c.token))).status).toBe(204);
      expect((await http(app).get(base).set(bearer(c.token))).body.data).toHaveLength(1);
    });

    it('member weak password / bad role / email in other org', async () => {
      const c = await withCompany();
      const base = `/api/v1/companies/${c.companyId}/members`;
      expect((await http(app).post(base).set(bearer(c.token)).send(body({ password: 'x' }))).body.error.code).toBe('WEAK_PASSWORD');
      expect((await http(app).post(base).set(bearer(c.token)).send(body({ role: 'god' }))).status).toBe(400);
      const other = await signup();
      const r = await http(app).post(base).set(bearer(c.token)).send(body({ email: other.email }));
      expect(r.status).toBe(409);
      expect(r.body.error.code).toBe('EMAIL_TAKEN');
    });

    it('admin cannot grant or take ownership; owner can promote', async () => {
      const c = await withCompany();
      const base = `/api/v1/companies/${c.companyId}/members`;
      const mk = async (role: string) => {
        const b = body({ role });
        const uid = (await http(app).post(base).set(bearer(c.token)).send(b)).body.data.userId;
        const token = (await http(app).post('/api/v1/auth/login').send({ email: b.email, password: PW })).body.data.token;
        return { uid, token };
      };
      const adm = await mk('admin');
      const forbid = (r: any) => { expect(r.status).toBe(403); expect(r.body.error.code).toBe('FORBIDDEN'); };
      forbid(await http(app).patch(`${base}/${adm.uid}`).set(bearer(adm.token)).send({ role: 'owner' }));
      forbid(await http(app).post(base).set(bearer(adm.token)).send(body({ role: 'owner' })));
      forbid(await http(app).delete(`${base}/${c.me.id}`).set(bearer(adm.token)));
      forbid(await http(app).patch(`${base}/${c.me.id}`).set(bearer(adm.token)).send({ role: 'viewer' }));
      expect((await http(app).post(base).set(bearer(adm.token)).send(body({ role: 'viewer' }))).status).toBe(201);
      const up = await http(app).patch(`${base}/${adm.uid}`).set(bearer(c.token)).send({ role: 'owner' });
      expect(up.status).toBe(200);
      // two owners now: the promoted owner may demote the original
      expect((await http(app).patch(`${base}/${c.me.id}`).set(bearer(adm.token)).send({ role: 'admin' })).status).toBe(200);
    });

    it('non-uuid userId -> 404; patching last owner to owner is a no-op 200', async () => {
      const c = await withCompany();
      const base = `/api/v1/companies/${c.companyId}/members`;
      expect((await http(app).delete(`${base}/zzz`).set(bearer(c.token))).status).toBe(404);
      expect((await http(app).patch(`${base}/zzz`).set(bearer(c.token)).send({ role: 'admin' })).status).toBe(404);
      expect((await http(app).patch(`${base}/${c.me.id}`).set(bearer(c.token)).send({ role: 'owner' })).status).toBe(200);
    });

    it('removing or demoting the last owner -> 409 LAST_OWNER', async () => {
      const c = await withCompany();
      const url = `/api/v1/companies/${c.companyId}/members/${c.me.id}`;
      const d = await http(app).delete(url).set(bearer(c.token));
      expect(d.status).toBe(409);
      expect(d.body.error).toMatchObject({ code: 'LAST_OWNER', message: 'A company needs at least one owner.' });
      const p = await http(app).patch(url).set(bearer(c.token)).send({ role: 'admin' });
      expect(p.status).toBe(409);
    });
  });

  it('signup -> POST /companies -> /me lists the company as owner', async () => {
    const { token } = await signup();
    const c = await http(app).post('/api/v1/companies').set(bearer(token)).send({ name: 'Acme', stateCode: '27', booksFrom: '2026-04-01' });
    expect(c.status).toBe(201);
    const me = await http(app).get('/api/v1/me').set(bearer(token));
    expect(me.body.data.companies).toMatchObject([{ id: c.body.data.id, name: 'Acme', role: 'owner' }]);
  });
});
