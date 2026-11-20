import { Kysely, sql, Transaction } from 'kysely';
import type { DB } from './database';

export function withOrgTx<T>(
  db: Kysely<DB>,
  orgId: string,
  fn: (tx: Transaction<DB>) => Promise<T>,
): Promise<T> {
  return db.transaction().execute(async (tx) => {
    await sql`select set_config('app.org_id', ${orgId}, true)`.execute(tx);
    return fn(tx);
  });
}
