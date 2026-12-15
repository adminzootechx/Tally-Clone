import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { buildGstCo } from './fixtures/gst-co';
import { createApp, http } from './helpers';

let app: INestApplication;
beforeAll(async () => { app = await createApp(); });
afterAll(async () => { await app.close(); });

type Co = Awaited<ReturnType<typeof buildGstCo>>;

describe('cost categories and centres', () => {
  let c: Co, dest: string, dept: string, india: string, goa: string, kerala: string, sales: string, travel: string;
  const patch = (p: string, b: object) => http(app).patch(c.base + p).set(c.auth).send(b);
  const del = (p: string) => http(app).delete(c.base + p).set(c.auth);
  const report = (q: string) => c.get(`/reports/cost-centres?${q}`);
  const row = (rows: any[], id: string) => rows.find((r) => r.centreId === id);

  beforeAll(async () => {
    c = await buildGstCo(app);
    dest = (await c.ok('/cost-categories', { name: 'Destination' })).id;
    dept = (await c.ok('/cost-categories', { name: 'Department' })).id;
    india = (await c.ok('/cost-centres', { categoryId: dest, name: 'India' })).id;
    goa = (await c.ok('/cost-centres', { categoryId: dest, name: 'Goa', parentId: india })).id;
    kerala = (await c.ok('/cost-centres', { categoryId: dest, name: 'Kerala', parentId: india })).id;
    sales = (await c.ok('/cost-centres', { categoryId: dept, name: 'Sales' })).id;
    travel = await c.led('Travel', 'Indirect Expenses', { costCentres: true });
  });

  it('keeps names unique, parents in the same category, and lists the tree', async () => {
    expect((await c.send('/cost-categories', { name: 'destination' })).body.error.code).toBe('DUPLICATE_NAME');
    expect((await c.send('/cost-centres', { categoryId: dest, name: 'goa' })).body.error.code).toBe('DUPLICATE_NAME');
    expect((await c.send('/cost-centres', { categoryId: dept, name: 'Ops', parentId: india })).body.error).toMatchObject({ code: 'PARENT_OTHER_CATEGORY', field: 'parentId' });
    expect((await c.send('/cost-centres', { categoryId: randomUUID(), name: 'X' })).body.error.code).toBe('COST_CATEGORY_NOT_FOUND');
    expect((await patch(`/cost-centres/${india}`, { parentId: goa })).body.error.code).toBe('PARENT_LOOP');
    const list = await c.get('/cost-centres');
    expect(list.categories.map((x: any) => x.name)).toEqual(['Department', 'Destination']);
    expect(list.centres.find((x: any) => x.id === goa)).toMatchObject({ name: 'Goa', categoryId: dest, parentId: india, active: true });
    expect((await c.get(`/ledgers/${travel}`)).costCentres).toBe(true);
  });

  it('posts a line split in two categories and reports it per centre, rolled up', async () => {
    const pay = await c.voucher('payment', '2026-06-10', [
      { ledgerId: travel, dr: '12000.00', costs: [{ centreId: goa, amount: '8000.00' }, { centreId: kerala, amount: '4000.00' }, { centreId: sales, amount: '12000.00' }] },
      { ledgerId: c.L.bank, cr: '12000.00' },
    ]);
    expect(pay.lines[0].costs).toEqual([
      { centreId: goa, centreName: 'Goa', categoryId: dest, amount: '8000.00' },
      { centreId: kerala, centreName: 'Kerala', categoryId: dest, amount: '4000.00' },
      { centreId: sales, centreName: 'Sales', categoryId: dept, amount: '12000.00' },
    ]);
    expect(pay.lines[1].costs).toEqual([]);
    const r = await report(`categoryId=${dest}&from=2026-06-01&to=2026-06-30`);
    expect(row(r.rows, india)).toMatchObject({ name: 'India', depth: 0, amount: { dr: '12000.00', cr: '' } });
    expect(row(r.rows, goa)).toMatchObject({ depth: 1, amount: { dr: '8000.00', cr: '' }, ledgers: [{ ledgerId: travel, name: 'Travel', amount: { dr: '8000.00', cr: '' } }] });
    expect(r.total).toEqual({ dr: '12000.00', cr: '' });
    expect((await report(`categoryId=${dest}&from=2026-07-01&to=2026-07-31`)).total).toEqual({ dr: '', cr: '' });
    expect((await del(`/cost-centres/${goa}`)).body.error.code).toBe('COST_CENTRE_IN_USE');
  });

  it('refuses a split that does not add up, an unknown centre, or costs on a ledger without them', async () => {
    const line = (costs: object[], ledgerId = travel) => [{ ledgerId, dr: '1000.00', costs }, { ledgerId: c.L.bank, cr: '1000.00' }];
    const bad = await c.send('/vouchers', { voucherTypeId: c.type('payment'), date: '2026-06-11', lines: line([{ centreId: goa, amount: '600.00' }, { centreId: sales, amount: '1000.00' }]) });
    expect(bad.body.error).toMatchObject({ code: 'COST_SPLIT_MISMATCH', field: 'lines[0].costs', message: 'Destination adds up to ₹600.00, but the line is ₹1,000.00.' });
    expect((await c.send('/vouchers', { voucherTypeId: c.type('payment'), date: '2026-06-11', lines: line([{ centreId: randomUUID(), amount: '1000.00' }]) })).body.error)
      .toMatchObject({ code: 'COST_CENTRE_NOT_FOUND', field: 'lines[0].costs[0].centreId' });
    expect((await c.send('/vouchers', { voucherTypeId: c.type('payment'), date: '2026-06-11', lines: line([{ centreId: goa, amount: '1000.00' }], c.L.rent) })).body.error)
      .toMatchObject({ code: 'COSTS_NOT_ALLOWED', field: 'lines[0].costs' });
    expect((await c.send('/vouchers', { voucherTypeId: c.type('payment'), date: '2026-06-11', lines: line([{ centreId: goa, amount: '-1000.00' }]) })).body.error.code).toBe('INVALID_AMOUNT');
    expect((await patch(`/cost-centres/${kerala}`, { active: false })).status).toBe(200);
    expect((await c.send('/vouchers', { voucherTypeId: c.type('payment'), date: '2026-06-11', lines: line([{ centreId: kerala, amount: '1000.00' }]) })).body.error.code).toBe('COST_CENTRE_NOT_FOUND');
    expect((await patch(`/cost-centres/${kerala}`, { active: true })).status).toBe(200);
  });

  it('alter replaces the split; cancel and reversal take it out of the report', async () => {
    const v = await c.voucher('journal', '2026-08-05', [{ ledgerId: travel, dr: '500.00', costs: [{ centreId: goa, amount: '500.00' }] }, { ledgerId: c.L.capital, cr: '500.00' }]);
    const put = await http(app).put(`${c.base}/vouchers/${v.id}`).set(c.auth).set('If-Match', String(v.version))
      .send({ voucherTypeId: v.voucherTypeId, date: '2026-08-05', lines: [{ ledgerId: travel, dr: '500.00', costs: [{ centreId: kerala, amount: '500.00' }] }, { ledgerId: c.L.capital, cr: '500.00' }] });
    expect(put.status).toBe(200);
    const aug = async () => (await report(`categoryId=${dest}&from=2026-08-01&to=2026-08-31`)).rows;
    expect(row(await aug(), goa).amount).toEqual({ dr: '', cr: '' });
    expect(row(await aug(), kerala).amount).toEqual({ dr: '500.00', cr: '' });
    const rev = (await c.send(`/vouchers/${v.id}/reverse`, { date: '2026-08-06' })).body.data;
    expect(rev.lines[0].costs).toEqual([{ centreId: kerala, centreName: 'Kerala', categoryId: dest, amount: '500.00' }]);
    expect(rev.lines[0].cr).toBe('500.00');
    expect(row(await aug(), kerala).amount).toEqual({ dr: '', cr: '' });
    const w = await c.voucher('journal', '2026-08-07', [{ ledgerId: travel, dr: '70.00', costs: [{ centreId: goa, amount: '70.00' }] }, { ledgerId: c.L.capital, cr: '70.00' }]);
    expect(row(await aug(), goa).amount).toEqual({ dr: '70.00', cr: '' });
    await c.send(`/vouchers/${w.id}/cancel`);
    expect(row(await aug(), goa).amount).toEqual({ dr: '', cr: '' });
  });

  it('turning costs off a ledger is refused while lines on it carry a split', async () => {
    expect((await patch(`/ledgers/${travel}`, { costCentres: false })).body.error.code).toBe('LEDGER_HAS_COSTS');
    const unused = await c.led('Postage', 'Indirect Expenses', { costCentres: true });
    expect((await patch(`/ledgers/${unused}`, { costCentres: false })).body.data.costCentres).toBe(false);
  });

  it('deletes an unused centre and renames one', async () => {
    const tmp = (await c.ok('/cost-centres', { categoryId: dept, name: 'Temp' })).id;
    expect((await patch(`/cost-centres/${tmp}`, { name: 'Ops' })).body.data.name).toBe('Ops');
    expect((await del(`/cost-centres/${tmp}`)).status).toBe(200);
    expect((await del(`/cost-centres/${india}`)).body.error.code).toBe('COST_CENTRE_IN_USE');
  });
});
