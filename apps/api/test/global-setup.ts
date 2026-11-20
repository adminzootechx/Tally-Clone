import './env';
import { Client } from 'pg';
import { migrate } from '../src/db/migrate';

export default async function () {
  const c = new Client({ connectionString: process.env.DATABASE_URL_MIGRATOR });
  await c.connect();
  await c.query('drop schema public cascade; create schema public');
  await c.end();
  await migrate();
}
