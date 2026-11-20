import { INestApplication } from '@nestjs/common';
import { buildTradingCo } from './fixtures/trading-co';
import { createApp, http } from './helpers';

const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });

describe('dashboard endpoints', () => {
  let app: INestApplication;
  let co: Awaited<ReturnType<typeof buildTradingCo>>;
  beforeAll(async () => { app = await createApp(); co = await buildTradingCo(app); });
  afterAll(async () => { await app.close(); });
  const get = (p: string, tok = co.token) => http(app).get(`${co.base}/dashboard/${p}`).set(bearer(tok));
  const member = async (role: string) => {
    const email = `${role}${Date.now()}${Math.random()}@t.test`;
    const r = await http(app).post(`${co.base}/members`).set(bearer(co.token)).send({ email, name: role, role, password: 'correct horse battery' });
    expect(r.status).toBe(201);
    return (await http(app).post('/api/v1/auth/login').send({ email, password: 'correct horse battery' })).body.data.token as string;
  };

  it('liquidity: bank first, total Dr 422000.00', async () => {
    const r = await get('liquidity?asOf=2026-11-20');
    expect(r.status).toBe(200);
    const d = r.body.data;
    expect(d.rows[0]).toMatchObject({ ledgerId: co.ledgers.hdfc, name: 'HDFC', kind: 'bank', balance: { dr: '422000.00', cr: '' }, reconciled: false, reconciledUpto: null });
    expect(d.rows.some((x: any) => x.kind === 'cash' && x.balance.dr === '0.00')).toBe(true);
    expect(d.total).toEqual({ dr: '422000.00', cr: '' });
  });

  it('receivables total 50000.00 (unallocated) and payables', async () => {
    const r = (await get('receivables?asOf=2026-11-20')).body.data;
    expect(r.total).toBe('50000.00');
    expect(r.buckets.unallocated).toBe('50000.00');
    const p = (await get('payables?asOf=2026-11-20')).body.data;
    expect(p.total).toBe('120000.00');
    expect(p.dueThisWeek).toBe('0.00');
  });

  it('pnl-trend equals profit-loss', async () => {
    const t = (await get('pnl-trend?asOf=2026-11-20')).body.data;
    const pl = (await http(app).get(`${co.base}/reports/profit-loss?from=2026-04-01&to=2026-11-20`).set(bearer(co.token))).body.data;
    expect(t.netProfit).toBe(pl.netProfit);
    expect(t.months.map((m: any) => m.month)).toEqual(['2026-04', '2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11']);
    expect(t.months.find((m: any) => m.month === '2026-05')).toEqual({ month: '2026-05', income: '200000.00', expense: '0.00' });
  });

  it('header', async () => {
    const r = await get('header?asOf=2026-11-20');
    expect(r.body.data).toEqual({ asOf: '2026-11-20', lockedUntil: null, lastApiPosting: null });
  });

  it('bad asOf 400; viewer 200; data_entry 403', async () => {
    const bad = await get('liquidity?asOf=2026-02-30');
    expect(bad.status).toBe(400);
    expect(bad.body.error).toMatchObject({ code: 'INVALID_DATE', field: 'asOf' });
    expect((await get('liquidity', await member('viewer'))).status).toBe(200);
    expect((await get('liquidity', await member('data_entry'))).status).toBe(403);
  });
});
