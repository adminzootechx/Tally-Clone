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

  it('P&L rolls nested groups into their parents without counting them twice', async () => {
    const t = await setup();
    const auth = { Authorization: `Bearer ${t.token}` };
    const groups = (await t.get('/groups')).body.data as any[];
    const parentId = groups.find((g) => g.name === 'Indirect Expenses').id;
    const created = await http(app).post(`${t.base}/groups`).set(auth).send({ name: 'Office Costs', parentId });
    expect(created.status).toBe(201);
    const moved = await http(app).patch(`${t.base}/ledgers/${t.ledgers.rent}`).set(auth).send({ groupId: created.body.data.id });
    expect(moved.status).toBe(200);
    const r = await t.get(`/reports/profit-loss?${Q}`);
    expect(r.status).toBe(200);
    expect(r.body.data.pl.expense).toMatchObject([
      { name: 'Indirect Expenses', depth: 0, amount: '25000.00', ledgers: [] },
      { name: 'Office Costs', depth: 1, amount: '25000.00', ledgers: [{ name: 'Rent', amount: '25000.00' }] },
    ]);
    expect(r.body.data.netProfit).toBe('52000.00');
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

  it('income/expense ledgers are per FY: statement opening and balance reset at FY start', async () => {
    const t = await setup();
    const same = await t.get(`/ledgers/${t.ledgers.rent}/statement?from=2026-07-01&to=2026-11-20`);
    expect(same.body.data.opening).toEqual({ dr: '0.00', cr: '' });
    expect(same.body.data.closing).toEqual({ dr: '25000.00', cr: '' });
    const mid = await t.get(`/ledgers/${t.ledgers.rent}/statement?from=2026-08-01&to=2026-11-20`);
    expect(mid.body.data.opening).toEqual({ dr: '25000.00', cr: '' });
    const next = await t.get(`/ledgers/${t.ledgers.rent}/statement?from=2027-04-01&to=2027-05-01`);
    expect(next.body.data.opening).toEqual({ dr: '0.00', cr: '' });
    expect(next.body.data.closing).toEqual({ dr: '0.00', cr: '' });
    const bal = (asOf: string) => http(app).get(`${t.base}/ledgers/${t.ledgers.rent}`).set({ Authorization: `Bearer ${t.token}` }).query({ asOf });
    expect((await bal('2026-11-20')).body.data.balance).toEqual({ dr: '25000.00', cr: '' });
    expect((await bal('2027-05-01')).body.data.balance).toEqual({ dr: '0.00', cr: '' });
    // Asset ledgers stay cumulative.
    const hdfc = await t.get(`/ledgers/${t.ledgers.hdfc}/statement?from=2027-04-01&to=2027-05-01`);
    expect(hdfc.body.data.opening.dr).not.toBe('');
  });

  it('data_entry can open the day book; viewer too', async () => {
    const t = await setup();
    const mk = async (role: string) => {
      const email = `db${Date.now()}${Math.random()}@t.test`;
      await http(app).post(`${t.base}/members`).set({ Authorization: `Bearer ${t.token}` }).send({ email, name: 'M', role, password: 'correct horse battery' });
      return (await http(app).post('/api/v1/auth/login').send({ email, password: 'correct horse battery' })).body.data.token as string;
    };
    expect((await t.get(`/reports/day-book?${Q}`, await mk('data_entry'))).status).toBe(200);
    expect((await t.get(`/reports/day-book?${Q}`, await mk('viewer'))).status).toBe(200);
    expect((await t.get(`/reports/trial-balance`, await mk('data_entry'))).status).toBe(403);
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

  it('cash and bank book includes openings, running balances and contra transfers', async () => {
    const t = await setup();
    const cash = ((await t.get('/ledgers/search?q=Cash')).body.data as any[]).find((l) => l.name === 'Cash').id;
    await t.post('contra', '2026-10-01', [{ ledgerId: cash, dr: '1000.00' }, { ledgerId: t.ledgers.hdfc, cr: '1000.00' }]);
    const r = await t.get(`/reports/cash-bank-book?${Q}`);
    expect(r.status).toBe(200);
    const d = r.body.data;
    expect(d.totals).toEqual({ opening: '300000.00', movement: '122000.00', closing: '422000.00' });
    const hdfc = d.accounts.find((a: any) => a.ledgerId === t.ledgers.hdfc);
    expect(hdfc).toMatchObject({ kind: 'bank', opening: '300000.00', movement: '121000.00', closing: '421000.00' });
    expect(hdfc.rows[0]).toMatchObject({ particulars: 'Freight Inward' });
    expect(hdfc.rows.at(-1)).toMatchObject({ particulars: 'Cash', cr: '1000.00', running: '421000.00' });
    const cashBook = d.accounts.find((a: any) => a.ledgerId === cash);
    expect(cashBook).toMatchObject({ kind: 'cash', opening: '0.00', movement: '1000.00', closing: '1000.00' });
    expect(cashBook.rows).toHaveLength(1);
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

  const plLedger = async (t: Awaited<ReturnType<typeof setup>>) =>
    ((await t.get('/ledgers/search?q=Profit')).body.data as any[]).find((l) => l.name === 'Profit & Loss A/c').id as string;
  const bal = async (t: Awaited<ReturnType<typeof setup>>, asOf: string) => {
    const b = await t.get(`/reports/balance-sheet?asOf=${asOf}`);
    expect(b.status).toBe(200);
    expect(b.body.data.totals.assets).toBe(b.body.data.totals.liabilities);
    const tb = (await t.get(`/reports/trial-balance?asOf=${asOf}`)).body.data;
    expect(tb.totals.dr).toBe(tb.totals.cr);
    return { b: b.body.data, tb };
  };
  const patch = (t: Awaited<ReturnType<typeof setup>>, id: string, body: object) =>
    http(app).patch(`${t.base}/ledgers/${id}`).set({ Authorization: `Bearer ${t.token}` }).send(body);

  it('renamed P&L A/c still carries prior profit; system ledger cannot be regrouped', async () => {
    const t = await setup();
    const pl = await plLedger(t);
    expect((await patch(t, pl, { name: 'Surplus' })).status).toBe(200);
    const { tb } = await bal(t, '2027-05-01');
    expect(tb.rows.flatMap((g: any) => g.ledgers).find((l: any) => l.ledgerId === pl).closing).toEqual({ dr: '', cr: '52000.00' });
    const groups = (await t.get('/groups')).body.data as any[];
    const r = await patch(t, pl, { groupId: groups.find((g) => g.name === 'Reserves & Surplus').id });
    expect(r.status).toBe(409);
    expect(r.body.error).toMatchObject({ code: 'SYSTEM_LEDGER_GROUP', field: 'groupId' });
  });

  it('a loss shows on the assets side and the sheet balances', async () => {
    const t = await setup();
    await t.post('payment', '2026-10-01', [{ ledgerId: t.ledgers.rent, dr: '100000.00' }, { ledgerId: t.ledgers.hdfc, cr: '100000.00' }]);
    const { b } = await bal(t, '2026-11-20');
    expect(b.profitAndLoss.total).toBe('-48000.00');
  });

  it('opening difference lands on liabilities when Dr openings exceed Cr', async () => {
    const t = await setup();
    expect((await patch(t, t.ledgers.furniture, { openingDr: '800000.00' })).status).toBe(200);
    const { b } = await bal(t, '2026-11-20');
    expect(b.openingDifference).toEqual({ amount: '600000.00', side: 'liabilities' });
  });

  it('a voucher posted straight to P&L A/c keeps the sheet balanced', async () => {
    const t = await setup();
    const pl = await plLedger(t);
    await t.post('journal', '2026-10-01', [{ ledgerId: pl, dr: '10000.00' }, { ledgerId: t.ledgers.capital, cr: '10000.00' }]);
    await bal(t, '2026-11-20');
    await bal(t, '2027-05-01');
  });

  it('group summary leaves the P&L A/c out of Capital Account, like the balance sheet', async () => {
    const t = await setup();
    const ca = ((await t.get('/groups')).body.data as any[]).find((g) => g.name === 'Capital Account').id;
    const r = (await t.get(`/reports/group-summary/${ca}?asOf=2026-11-20`)).body.data;
    expect(r.ledgers.map((l: any) => l.name)).toEqual(['Capital']);
    expect(r.closing).toEqual({ dr: '', cr: '500000.00' });
  });

  it('data_entry cannot view reports', async () => {
    const t = await setup();
    const email = `de${Date.now()}@t.test`;
    await http(app).post(`${t.base}/members`).set({ Authorization: `Bearer ${t.token}` }).send({ email, name: 'DE', role: 'data_entry', password: 'correct horse battery' });
    const de = (await http(app).post('/api/v1/auth/login').send({ email, password: 'correct horse battery' })).body.data.token;
    expect((await t.get('/reports/trial-balance?asOf=2026-11-20', de)).status).toBe(403);
  });
});
