import './env';
import { Client } from 'pg';
import { migrate } from '../src/db/migrate';

export default async function () {
  const dbName = new URL(process.env.DATABASE_URL_MIGRATOR!).pathname.slice(1);
  if (dbName !== 'bahi_test') throw new Error(`Refusing to drop schema on database "${dbName}"`);
  const c = new Client({ connectionString: process.env.DATABASE_URL_MIGRATOR });
  await c.connect();
  await c.query('drop schema public cascade; create schema public');
  await c.end();
  await migrate();
}
