import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { buildGstCo } from './fixtures/gst-co';
import { createApp, http } from './helpers';

let app: INestApplication;
beforeAll(async () => { app = await createApp(); });
afterAll(async () => { await app.close(); });

const PDF = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.from('bill from the supplier')]);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('pixels')]);

describe('attachments on vouchers and drafts', () => {
  let c: Awaited<ReturnType<typeof buildGstCo>>, v: any;
  const up = (entity: string, id: string, body: Buffer, type = 'application/pdf', name = 'bill.pdf') =>
    http(app).post(`${c.base}/attachments?entity=${entity}&entityId=${id}&name=${encodeURIComponent(name)}`).set(c.auth).set('Content-Type', type).send(body);
  const list = (entity: string, id: string) => c.get(`/attachments?entity=${entity}&entityId=${id}`);

  beforeAll(async () => {
    c = await buildGstCo(app);
    v = await c.voucher('payment', '2026-06-10', [{ ledgerId: c.L.rent, dr: '100.00' }, { ledgerId: c.L.bank, cr: '100.00' }]);
  });

  it('stores a file against a voucher, lists it and gives the same bytes back', async () => {
    const r = await up('voucher', v.id, PDF);
    expect(r.status).toBe(201);
    expect(r.body.data).toMatchObject({ name: 'bill.pdf', contentType: 'application/pdf', size: PDF.length });
    expect(r.body.data.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect((await list('voucher', v.id)).map((a: any) => a.name)).toEqual(['bill.pdf']);
    const d = await http(app).get(`${c.base}/attachments/${r.body.data.id}/file`).set(c.auth).buffer(true).parse((res, cb) => {
      const parts: Buffer[] = []; res.on('data', (x: Buffer) => parts.push(x)); res.on('end', () => cb(null, Buffer.concat(parts)));
    });
    expect(d.status).toBe(200);
    expect(d.headers['content-type']).toBe('application/pdf');
    expect(d.headers['content-disposition']).toBe('attachment; filename="bill.pdf"');
    expect(Buffer.compare(d.body, PDF)).toBe(0);
  });

  it('checks the file itself, not only what the browser says it is', async () => {
    expect((await up('voucher', v.id, Buffer.from('plain words'), 'application/pdf')).body.error.code).toBe('UNSUPPORTED_FILE');
    expect((await up('voucher', v.id, PNG, 'image/png', 'proof.png')).status).toBe(201);
    expect((await up('voucher', v.id, Buffer.from('a,b'), 'text/csv')).status).toBe(415);
    expect((await up('voucher', v.id, Buffer.alloc(0), 'application/pdf')).body.error.code).toBe('UNSUPPORTED_FILE');
  });

  it('refuses an unknown document, an unknown kind, and a file over 10 MB', async () => {
    expect((await up('voucher', randomUUID(), PDF)).status).toBe(404);
    const hindi = (await up('voucher', v.id, PDF, 'application/pdf', 'बिल.pdf')).body.data;
    const f = await http(app).get(`${c.base}/attachments/${hindi.id}/file`).set(c.auth);
    expect(f.headers['content-disposition']).toBe(`attachment; filename="___.pdf"; filename*=UTF-8''${encodeURIComponent('बिल.pdf')}`);
    expect((await up('ledger', v.id, PDF)).body.error.field).toBe('entity');
    const big = Buffer.concat([Buffer.from('%PDF-'), Buffer.alloc(10 * 1024 * 1024)]);
    expect((await up('voucher', v.id, big)).status).toBe(413);
  });

  it('attaches to a draft too, and removal keeps the history', async () => {
    const d = (await http(app).post(`${c.base}/voucher-drafts`).set(c.auth).set('Idempotency-Key', randomUUID())
      .send({ voucherTypeId: c.type('payment'), date: '2026-06-11', lines: [{ ledgerId: c.L.rent, dr: '5.00' }, { ledgerId: c.L.bank, cr: '5.00' }] })).body.data;
    const a = (await up('voucher_draft', d.id, PDF, 'application/pdf', 'quote.pdf')).body.data;
    expect((await list('voucher_draft', d.id)).length).toBe(1);
    expect((await http(app).delete(`${c.base}/attachments/${a.id}`).set(c.auth)).status).toBe(200);
    expect(await list('voucher_draft', d.id)).toEqual([]);
    expect((await http(app).get(`${c.base}/attachments/${a.id}/file`).set(c.auth)).status).toBe(404);
    const log = await c.get('/edit-log?limit=5');
    expect(log.some((e: any) => e.entity === 'attachment' && e.action === 'delete')).toBe(true);
  });
});
