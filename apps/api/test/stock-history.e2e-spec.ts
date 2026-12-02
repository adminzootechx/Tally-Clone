import { INestApplication } from '@nestjs/common';
import { buildGstCo } from './fixtures/gst-co';
import { createApp, http } from './helpers';

let app: INestApplication;
beforeAll(async () => { app = await createApp(); });
afterAll(() => app.close());

it('pages through same-day stock documents without duplicates and rejects invalid cursors', async () => {
  const c = await buildGstCo(app);
  const item = await c.item('Stock for history', 'pcs', { openingQty: '10', openingValue: '100.00' });
  for (let i = 0; i < 3; i++) {
    await c.ok('/stock-journals', { date: '2026-05-01', narration: `Adjustment ${i}`, consume: [{ itemId: item, qty: '1' }] });
  }
  const page = (cursor?: string) => http(app).get(`${c.base}/stock-docs`).set(c.auth).query({ limit: 1, ...(cursor ? { cursor } : {}) });
  const seen: string[] = [];
  let cursor: string | undefined;
  for (let i = 0; i < 3; i++) {
    const r = await page(cursor);
    expect(r.status).toBe(200);
    expect(r.body.data).toHaveLength(1);
    seen.push(r.body.data[0].id);
    cursor = r.body.meta.nextCursor;
    if (i < 2) expect(cursor).toBeTruthy();
  }
  expect(cursor).toBeNull();
  expect(new Set(seen).size).toBe(3);
  const bad = await page('invalid');
  expect(bad.status).toBe(400);
  expect(bad.body.error.code).toBe('BAD_CURSOR');
});

it('cancels a stock adjustment, restores stock and retains its history', async () => {
  const c = await buildGstCo(app);
  const item = await c.item('Adjustable stock', 'pcs', { openingQty: '10', openingValue: '100.00' });
  const doc = await c.ok('/stock-journals', { date: '2026-05-01', consume: [{ itemId: item, qty: '3' }] });
  const quantity = async () => (await c.get('/reports/stock?asOf=2026-05-01')).rows.find((r: any) => r.itemId === item).qty;
  expect(await quantity()).toBe('7');
  const cancelled = await c.send(`/stock-docs/${doc.id}/cancel`, {});
  expect(cancelled.status).toBe(200);
  expect(await quantity()).toBe('10');
  expect((await c.get('/stock-docs')).find((d: any) => d.id === doc.id).status).toBe('cancelled');
  expect((await c.send(`/stock-docs/${doc.id}/cancel`, {})).body.error.code).toBe('VOUCHER_CANCELLED');
});
