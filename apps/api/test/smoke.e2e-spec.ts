import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { Kysely } from 'kysely';
import { DB } from '../src/db/database';
import { withOrgTx } from '../src/db/tx';
import { createApp, http } from './helpers';

describe('smoke: signup -> payment -> balance sheet', () => {
  let app: INestApplication;
  beforeAll(async () => { app = await createApp(); });
  afterAll(async () => { await app.close(); });

  it('runs the whole flow and the balance sheet balances', async () => {
    expect((await http(app).get('/api/v1/health')).body.data).toEqual({ status: 'ok', db: 'ok' });

    const s = await http(app).post('/api/v1/auth/signup')
      .send({ orgName: 'Smoke Org', name: 'Owner', email: `smoke${Date.now()}@t.test`, password: 'correct horse battery' });
    const auth = { Authorization: `Bearer ${s.body.data.token}` };
    const me = (await http(app).get('/api/v1/me').set(auth)).body.data;
    const c = await http(app).post('/api/v1/companies').set(auth).send({ name: 'Smoke Co', stateCode: '24', booksFrom: '2026-04-01' });
    const base = `/api/v1/companies/${c.body.data.id}`;

    const groups = (await http(app).get(`${base}/groups`).set(auth)).body.data as any[];
    const mk = async (name: string, group: string, extra: object = {}) => {
      const r = await http(app).post(`${base}/ledgers`).set(auth).send({ name, groupId: groups.find((g) => g.name === group).id, ...extra });
      expect(r.status).toBe(201);
      return r.body.data.id as string;
    };
    const hdfc = await mk('HDFC Current', 'Bank Accounts', { openingDr: '100000.00' });
    const rent = await mk('Rent', 'Indirect Expenses');

    const db = app.get<Kysely<DB>>(DB);
    const types = await withOrgTx(db, me.orgId, (tx) => tx.selectFrom('voucher_types').select(['id', 'base_type']).where('company_id', '=', c.body.data.id).execute());
    const payment = types.find((t) => t.base_type === 'payment')!.id;

    const v = await http(app).post(`${base}/vouchers`).set(auth).set('Idempotency-Key', randomUUID())
      .send({ voucherTypeId: payment, date: '2026-05-01', lines: [{ ledgerId: rent, dr: '25000.00' }, { ledgerId: hdfc, cr: '25000.00' }] });
    expect(v.status).toBe(201);
    expect(v.body.data.number).toBe('PY/0001');

    const bs = await http(app).get(`${base}/reports/balance-sheet?asOf=2026-11-20`).set(auth);
    expect(bs.status).toBe(200);
    expect(bs.body.data.totals.assets).toBe(bs.body.data.totals.liabilities);
  });
});
