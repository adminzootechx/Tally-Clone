import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import { Client, escapeLiteral } from 'pg';

export async function migrate(): Promise<void> {
  const dir = join(__dirname, '../../migrations');
  const c = new Client({ connectionString: process.env.DATABASE_URL_MIGRATOR });
  await c.connect();
  try {
    await c.query('select pg_advisory_lock(727274)');
    await c.query(
      'create table if not exists _migrations(name text primary key, applied_at timestamptz not null default now())',
    );
    const done = new Set((await c.query('select name from _migrations')).rows.map((r) => r.name));
    for (const f of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
      if (done.has(f)) continue;
      await c.query('begin');
      try {
        await c.query(readFileSync(join(dir, f), 'utf8'));
        await c.query('insert into _migrations(name) values ($1)', [f]);
        await c.query('commit');
      } catch (e) {
        await c.query('rollback');
        throw e;
      }
    }
    // The LOGIN role is created passwordless by 0001; the password comes from the environment, never from git.
    if (process.env.BAHI_APP_PASSWORD) {
      await c.query(`alter role bahi_app password ${escapeLiteral(process.env.BAHI_APP_PASSWORD)}`);
    }
  } finally {
    await c.end();
  }
}
