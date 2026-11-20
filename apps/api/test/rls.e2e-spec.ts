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

  it('bahi_app has no BYPASSRLS', async () => {
    const r = await sql<{ rolbypassrls: boolean }>`select rolbypassrls from pg_roles where rolname='bahi_app'`.execute(db);
    expect(r.rows[0].rolbypassrls).toBe(false);
  });
});
