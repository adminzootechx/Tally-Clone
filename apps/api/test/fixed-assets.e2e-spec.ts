import { INestApplication } from '@nestjs/common';
import { buildGstCo } from './fixtures/gst-co';
import { createApp, http } from './helpers';

let app: INestApplication;
beforeAll(async () => { app = await createApp(); });
afterAll(async () => { await app.close(); });

describe('fixed asset register and depreciation', () => {
  let c: Awaited<ReturnType<typeof buildGstCo>>, computers: string, vehicles: string, dep: string, laptop: any, car: any;
  const run = (upTo: string) => c.send('/fixed-assets/depreciation', { upTo });
  const reg = (asOf: string) => c.get(`/fixed-assets?asOf=${asOf}`);
  const row = (r: any, id: string) => r.assets.find((a: any) => a.id === id);

  beforeAll(async () => {
    c = await buildGstCo(app);
    computers = await c.led('Computers', 'Fixed Assets');
    vehicles = await c.led('Vehicles', 'Fixed Assets');
    dep = await c.led('Depreciation', 'Indirect Expenses');
    await c.voucher('payment', '2026-04-01', [{ ledgerId: computers, dr: '120000.00' }, { ledgerId: c.L.bank, cr: '120000.00' }]);
    await c.voucher('payment', '2026-04-01', [{ ledgerId: vehicles, dr: '800000.00' }, { ledgerId: c.L.bank, cr: '800000.00' }]);
    laptop = await c.ok('/fixed-assets', { name: 'Laptops (10)', tag: 'IT-001', assetLedgerId: computers, depreciationLedgerId: dep,
      purchaseDate: '2026-04-01', cost: '120000.00', method: 'slm', lifeMonths: 36, location: 'Mumbai office', custodian: 'IT team' });
    car = await c.ok('/fixed-assets', { name: 'Delivery van', assetLedgerId: vehicles, depreciationLedgerId: dep,
      purchaseDate: '2026-04-01', cost: '800000.00', salvage: '50000.00', method: 'wdv', ratePct: '15' });
  });

  it('keeps the register details', () => {
    expect(laptop).toMatchObject({ name: 'Laptops (10)', tag: 'IT-001', method: 'slm', lifeMonths: 36, status: 'active', depreciatedTo: null, location: 'Mumbai office' });
    expect(car).toMatchObject({ method: 'wdv', ratePct: '15.00', salvage: '50000.00' });
  });

  it('posts one journal per run for what accrued since the last run, and never twice', async () => {
    const r = await run('2026-09-30');
    expect(r.status).toBe(201);
    const v = r.body.data.voucher;
    expect(v.narration).toBe('Depreciation up to 30 Sep 2026');
    expect(v.lines.map((l: any) => [l.ledgerName, l.dr, l.cr])).toEqual([
      ['Depreciation', '82436.44', ''], ['Computers', '', '20000.00'], ['Vehicles', '', '62436.44'],
    ]);
    expect((await run('2026-09-30')).body.error.code).toBe('NOTHING_TO_DEPRECIATE');
    const r2 = (await run('2027-03-31')).body.data.voucher;
    expect(r2.lines[1]).toMatchObject({ ledgerName: 'Computers', cr: '20000.00' });
    const book = await reg('2027-03-31');
    expect(row(book, laptop.id)).toMatchObject({ cost: '120000.00', depreciation: '40000.00', bookValue: '80000.00', depreciatedTo: '2027-03-31' });
    expect(row(book, car.id)).toMatchObject({ depreciation: '120000.00', bookValue: '680000.00' });
    expect(book.totals).toEqual({ cost: '920000.00', depreciation: '160000.00', bookValue: '760000.00' });
    expect(row(await reg('2026-12-31'), laptop.id).depreciation).toBe('20000.00');
    await c.all('2027-03-31');
  });

  it('cancelling the latest run puts the assets back; an earlier run waits for it', async () => {
    const r = (await run('2027-06-30')).body.data;
    const runs = await c.get('/fixed-assets/depreciation');
    const earlier = runs.find((x: any) => x.upTo === '2027-03-31');
    expect((await c.send(`/vouchers/${earlier.voucherId}/cancel`)).body.error.code).toBe('HAS_DEPENDENTS');
    expect((await c.send(`/vouchers/${r.voucher.id}/reverse`, { date: '2027-07-01' })).body.error.code).toBe('DEPRECIATION_RUN');
    expect((await c.send(`/vouchers/${r.voucher.id}/cancel`)).status).toBe(200);
    expect(row(await reg('2027-06-30'), laptop.id)).toMatchObject({ depreciatedTo: '2027-03-31', depreciation: '40000.00' });
  });

  it('disposal stops depreciation at the disposal date', async () => {
    const d = await c.ok(`/fixed-assets/${laptop.id}/dispose`, { date: '2027-05-15' });
    expect(d).toMatchObject({ status: 'disposed', disposedOn: '2027-05-15' });
    const v = (await run('2027-12-31')).body.data.voucher;
    const pc = v.lines.find((l: any) => l.ledgerName === 'Computers');
    expect(pc.cr).toBe('4946.24');
    expect(row(await reg('2027-12-31'), laptop.id).depreciatedTo).toBe('2027-05-15');
  });

  it('refuses a bad asset', async () => {
    const base = { name: 'X', assetLedgerId: computers, depreciationLedgerId: dep, purchaseDate: '2026-04-01', cost: '10.00', method: 'slm', lifeMonths: 12 };
    expect((await c.send('/fixed-assets', { ...base, lifeMonths: 0 })).body.error.field).toBe('lifeMonths');
    expect((await c.send('/fixed-assets', { ...base, method: 'wdv', ratePct: '0' })).body.error.field).toBe('ratePct');
    expect((await c.send('/fixed-assets', { ...base, salvage: '11.00' })).body.error.field).toBe('salvage');
    expect((await c.send('/fixed-assets', { ...base, assetLedgerId: c.L.rent })).body.error.field).toBe('assetLedgerId');
    expect((await c.send('/fixed-assets', { ...base, depreciationLedgerId: computers })).body.error.field).toBe('depreciationLedgerId');
    expect((await c.send('/fixed-assets', { ...base, tag: 'IT-001' })).body.error.code).toBe('DUPLICATE_TAG');
    expect((await http(app).get(`${c.base}/fixed-assets?asOf=nope`).set(c.auth)).body.error.field).toBe('asOf');
  });
});
