import { INestApplication } from '@nestjs/common';
import { createApp, http } from './helpers';
import { buildTradingCo } from './fixtures/trading-co';

describe('financial statements', () => {
  let app: INestApplication;
  beforeAll(async () => { app = await createApp(); });
  afterAll(async () => { await app.close(); });

  const setup = async () => {
    const f = await buildTradingCo(app);
    const get = (path: string, tok = f.token) => http(app).get(`${f.base}${path}`).set({ Authorization: `Bearer ${tok}` });
    return { ...f, get };
  };
  const Q = 'from=2026-04-01&to=2026-11-20';

  it('profit & loss: gross and net profit', async () => {
    const t = await setup();
    const r = await t.get(`/reports/profit-loss?${Q}`);
    expect(r.status).toBe(200);
    expect(r.body.data.trading.grossProfit).toBe('75000.00');
    expect(r.body.data.netProfit).toBe('52000.00');
    expect(r.body.data.pl.expense[0].amount).toBe('25000.00');
  });

  it('balance sheet balances; opening difference on assets; P&L total', async () => {
    const t = await setup();
    const r = await t.get('/reports/balance-sheet?asOf=2026-11-20');
    expect(r.status).toBe(200);
    const d = r.body.data;
    expect(d.profitAndLoss.total).toBe('52000.00');
    expect(d.profitAndLoss.currentPeriod).toBe('52000.00');
    expect(d.openingDifference).toEqual({ amount: '50000.00', side: 'assets' });
    expect(d.totals.assets).toBe(d.totals.liabilities);
    expect(d.totals.assets).toBe('672000.00');
  });

  it('balance sheet in the next FY carries the profit into opening', async () => {
    const t = await setup();
    const d = (await t.get('/reports/balance-sheet?asOf=2027-05-01')).body.data;
    expect(d.profitAndLoss).toEqual({ opening: '52000.00', currentPeriod: '0.00', total: '52000.00' });
    expect(d.totals.assets).toBe(d.totals.liabilities);
  });

  it('trial balance totals agree, and the prior-year profit sits in P&L A/c', async () => {
    const t = await setup();
    for (const asOf of ['2026-11-20', '2027-05-01']) {
      const d = (await t.get(`/reports/trial-balance?asOf=${asOf}`)).body.data;
      expect(d.totals.dr).toBe(d.totals.cr);
      expect(d.openingDifference).toEqual({ dr: '50000.00', cr: '' });
    }
    const d = (await t.get('/reports/trial-balance?asOf=2027-05-01')).body.data;
    const pl = d.rows.flatMap((g: any) => g.ledgers).find((l: any) => l.name === 'Profit & Loss A/c');
    expect(pl.closing).toEqual({ dr: '', cr: '52000.00' });
    expect(d.rows.find((g: any) => g.name === 'Sales Accounts').closing).toEqual({ dr: '0.00', cr: '' });
  });

  it('ledger statement of HDFC', async () => {
    const t = await setup();
    const r = await t.get(`/ledgers/${t.ledgers.hdfc}/statement?${Q}`);
    expect(r.status).toBe(200);
    const d = r.body.data;
    expect(d.opening).toEqual({ dr: '300000.00', cr: '' });
    expect(d.closing).toEqual({ dr: '422000.00', cr: '' });
    expect(d.rows).toHaveLength(4);
    expect(d.rows[0]).toMatchObject({ date: '2026-06-10', particulars: 'Freight Inward', cr: '5000.00', running: { dr: '295000.00', cr: '' } });
    const m = (await t.get(`/ledgers/${t.ledgers.mehta}/statement?from=2026-09-01&to=2026-11-20`)).body.data;
    expect(m.opening).toEqual({ dr: '200000.00', cr: '' });
  });

  it('cancelled voucher drops out of profit but stays in the day book', async () => {
    const t = await setup();
    const c = await http(app).post(`${t.base}/vouchers/${t.voucherIds.rent}/cancel`).set({ Authorization: `Bearer ${t.token}` }).send({});
    expect(c.status).toBeLessThan(300);
    expect((await t.get(`/reports/profit-loss?${Q}`)).body.data.netProfit).toBe('77000.00');
    const db = (await t.get(`/reports/day-book?${Q}`)).body.data;
    expect(db).toHaveLength(6);
    const rent = db.find((v: any) => v.id === t.voucherIds.rent);
    expect(rent.status).toBe('cancelled');
    expect(rent.entries).toEqual([{ ledgerName: 'Rent', dr: '25000.00', cr: '' }, { ledgerName: 'HDFC', dr: '', cr: '25000.00' }]);
  });

  it('group summary', async () => {
    const t = await setup();
    const groups = (await t.get('/groups')).body.data as any[];
    const ca = groups.find((g) => g.name === 'Current Assets').id;
    const r = await t.get(`/reports/group-summary/${ca}?asOf=2026-11-20`);
    expect(r.status).toBe(200);
    expect(r.body.data.children.find((c: any) => c.name === 'Bank Accounts').closing).toEqual({ dr: '422000.00', cr: '' });
    expect(r.body.data.closing).toEqual({ dr: '472000.00', cr: '' });
  });

  it('validates input and ids', async () => {
    const t = await setup();
    expect((await t.get('/reports/trial-balance?asOf=2026-02-30')).body.error).toMatchObject({ code: 'INVALID_DATE', field: 'asOf' });
    const r = await t.get('/reports/profit-loss?from=2026-05-01&to=2026-04-01');
    expect(r.body.error.code).toBe('INVALID_RANGE');
    expect((await t.get('/reports/profit-loss?from=2026-05-01')).status).toBe(400);
    expect((await t.get('/ledgers/nope/statement?from=2026-04-01&to=2026-05-01')).status).toBe(404);
    expect((await t.get('/reports/group-summary/00000000-0000-4000-8000-000000000000')).status).toBe(404);
    const other = await setup();
    expect((await other.get(`/ledgers/${t.ledgers.hdfc}/statement?${Q}`)).status).toBe(404);
  });
});
