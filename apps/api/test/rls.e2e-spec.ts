import { Kysely, PostgresDialect, sql } from 'kysely';
import { Pool } from 'pg';
import type { DB as Schema } from '../src/db/schema';
import { withOrgTx } from '../src/db/tx';

const mk = (url: string) => new Kysely<Schema>({ dialect: new PostgresDialect({ pool: new Pool({ connectionString: url }) }) });

describe('tenancy RLS', () => {
  const admin = mk(process.env.DATABASE_URL_MIGRATOR!);
  const db = mk(process.env.DATABASE_URL!);
  let A: string, B: string;

  beforeAll(async () => {
    const orgs = await admin.insertInto('orgs').values([{ name: 'A' }, { name: 'B' }]).returning('id').execute();
    [A, B] = orgs.map((o) => o.id);
    await admin.insertInto('companies').values([
      { org_id: A, name: 'CoA' },
      { org_id: B, name: 'CoB' },
    ]).execute();
  });
  afterAll(async () => {
    await admin.destroy();
    await db.destroy();
  });

  it('sees only own org companies', async () => {
    const rows = await withOrgTx(db, A, (tx) => tx.selectFrom('companies').selectAll().execute());
    expect(rows.map((r) => r.name)).toEqual(['CoA']);
  });

  it('no app.org_id -> no rows', async () => {
    expect(await db.selectFrom('companies').selectAll().execute()).toEqual([]);
  });

  it('cannot insert into another org', async () => {
    await expect(
      withOrgTx(db, A, (tx) => tx.insertInto('companies').values({ org_id: B, name: 'X' }).execute()),
    ).rejects.toThrow(/new row violates row-level security policy/);
  });

  it('cross-org FK: membership to another org company fails', async () => {
    const [cb] = await admin.selectFrom('companies').select('id').where('org_id', '=', B).execute();
    const u = await admin.insertInto('users').values({ org_id: A, name: 'm', email: 'm@a.test', password_hash: 'h' }).returning('id').executeTakeFirstOrThrow();
    await expect(
      withOrgTx(db, A, (tx) => tx.insertInto('memberships').values({ org_id: A, user_id: u.id, company_id: cb.id, role: 'viewer' }).execute()),
    ).rejects.toThrow(/foreign key/);
  });

  it('auth functions work as bahi_app without app.org_id', async () => {
    const { rows } = await sql<{ id: string }>`select auth_create_org('Z') as id`.execute(db);
    const Z = rows[0].id;
    expect(Z).toMatch(/^[0-9a-f-]{36}$/);
    const u = await admin.insertInto('users').values({ org_id: Z, name: 'n', email: 'Zed@Example.com', password_hash: 'ph' }).returning('id').executeTakeFirstOrThrow();
    await admin.insertInto('sessions').values([
      { org_id: Z, user_id: u.id, token_hash: Buffer.from('live'), expires_at: new Date(Date.now() + 3600e3) },
      { org_id: Z, user_id: u.id, token_hash: Buffer.from('dead'), expires_at: new Date(Date.now() - 3600e3) },
    ]).execute();
    const f = await sql<any>`select * from auth_find_user('zed@example.COM')`.execute(db);
    expect(f.rows).toEqual([{ id: u.id, org_id: Z, password_hash: 'ph', status: 'active' }]);
    const live = await sql<any>`select * from auth_find_session(${Buffer.from('live')})`.execute(db);
    expect(live.rows).toHaveLength(1);
    expect(live.rows[0]).toMatchObject({ org_id: Z, user_id: u.id });
    const dead = await sql<any>`select * from auth_find_session(${Buffer.from('dead')})`.execute(db);
    expect(dead.rows).toHaveLength(0);
  });

  it('bahi_app has no BYPASSRLS', async () => {
    const r = await sql<{ rolbypassrls: boolean }>`select rolbypassrls from pg_roles where rolname='bahi_app'`.execute(db);
    expect(r.rows[0].rolbypassrls).toBe(false);
  });
});
