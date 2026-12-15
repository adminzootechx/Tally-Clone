import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { execFileSync } from 'child_process';
import { join } from 'path';
import { sql } from 'kysely';
import { MailSource } from '../src/banking/mail-source';
import { StatementMailService } from '../src/banking/statement-mail.service';
import { seal, unseal } from '../src/common/secret';
import { DB } from '../src/db/database';
import { withOrgTx } from '../src/db/tx';
import { buildGstCo } from './fixtures/gst-co';
import { createApp, http } from './helpers';

type Row = [string, string, string, string, string];
const ROWS: Row[] = [['01/06/2026', 'UPI RENT JUNE', '12,000.00', '', '4,88,000.00'], ['03/06/2026', 'NEFT CUSTOMER MH', '', '1,180.00', '4,89,180.00'], ['05/06/2026', 'SMS CHARGES', '17.70', '', '4,89,162.30']];
const HEAD = ['Date', 'Narration', 'Withdrawal', 'Deposit', 'Balance'];
const csv = (rows: Row[], top = 'Account XXXXXX4321') => Buffer.from([`"${top}"`, HEAD.join(','), ...rows.map((r) => r.map((x) => `"${x}"`).join(','))].join('\n'));
const pdf = async (rows: Row[], password?: string, account = '4321') =>
  execFileSync(process.execPath, [join(__dirname, 'fixtures/make-pdf.cjs'), JSON.stringify({ rows, head: HEAD, password, account })]);
const email = (o: { to: string; from?: string; subject?: string; file?: [string, string, Buffer]; text?: string; auth?: string; id?: string }) => Buffer.from([
  `Delivered-To: ${o.to}`, ...(o.auth ? [`Authentication-Results: mx.test; ${o.auth}`] : []), `From: Bank <${o.from ?? 'statements@hdfcbank.net'}>`, 'To: owner@company.test', `Subject: ${o.subject ?? 'Your statement'}`,
  `Message-ID: <${o.id ?? randomUUID()}@bank>`, 'Date: Mon, 08 Jun 2026 06:00:00 +0530', 'MIME-Version: 1.0', 'Content-Type: multipart/mixed; boundary=b1', '', '--b1', 'Content-Type: text/plain', '', o.text ?? 'Please find attached.',
  ...(o.file ? ['--b1', `Content-Type: ${o.file[1]}; name="${o.file[0]}"`, `Content-Disposition: attachment; filename="${o.file[0]}"`, 'Content-Transfer-Encoding: base64', '', o.file[2].toString('base64').replace(/(.{76})/g, '$1\r\n')] : []), '--b1--', ''].join('\r\n'));

class FakeMailbox extends MailSource {
  box: { raw: Buffer; seen: boolean }[] = [];
  address() { return 'statements@fileit.test'; }
  async each(handle: (m: { uid: number; raw: Buffer }) => Promise<boolean>) { for (const [uid, m] of this.box.entries()) if (!m.seen) m.seen = await handle({ uid, raw: m.raw }); }
}

let app: INestApplication, box: FakeMailbox;
beforeAll(async () => {
  process.env.FILEIT_SECRET_KEY = 'a-test-key-that-is-long-enough-to-use'; process.env.CRON_SECRET = 'cron-test';
  app = await createApp(); box = new FakeMailbox();
  (app.get(StatementMailService) as any).source = box;
  const { StatementMailController } = await import('../src/banking/statement-mail.controller');
  (app.get(StatementMailController) as any).source = box;
});
afterAll(async () => { await app.close(); });
beforeEach(() => { box.box = []; });

describe('bank statements by email', () => {
  let c: Awaited<ReturnType<typeof buildGstCo>>, B: string, address: string;
  const job = (secret = 'cron-test') => http(app).get('/api/v1/jobs/bank-mail').set('Authorization', `Bearer ${secret}`);
  const deliver = async (...m: Buffer[]) => { box.box.push(...m.map((raw) => ({ raw, seen: false }))); const r = await job(); expect(r.status).toBe(200); return r.body.data; };
  const put = (b: object, ledger = c.L.bank) => http(app).put(`${c.base}/bank/${ledger}/mail`).set(c.auth).send(b);
  const latest = async () => (await c.get(`${B}/mail`)).mails;
  const lines = async () => (await c.get(`${B}?asOf=2026-06-30`)).lines as any[];

  beforeEach(async () => {
    c = await buildGstCo(app); B = `/bank/${c.L.bank}`;
    await http(app).patch(`${c.base}/ledgers/${c.L.bank}`).set(c.auth).send({ bankAccountNoLast4: '4321' });
    address = (await put({ senders: ['HDFCbank.net'], password: 'ABCD1234' })).body.data.address;
  });

  it('imports a password PDF, suggests the match, and posts nothing by itself', async () => {
    expect(address).toMatch(/^statements\+[a-z0-9]{24}@fileit\.test$/);
    await c.voucher('payment', '2026-06-01', [{ ledgerId: c.L.rent, dr: '12000.00' }, { ledgerId: c.L.bank, cr: '12000.00' }]);
    const before = (await c.get('/vouchers')).length;
    expect(await deliver(email({ to: address, from: 'noreply@mail.hdfcbank.net', file: ['stmt.pdf', 'application/pdf', await pdf(ROWS, 'ABCD1234')] }))).toMatchObject({ checked: 1, imported: 1, attention: 0 });
    expect((await lines()).map((l) => [l.date, l.description, l.amount, l.balance])).toEqual([
      ['2026-06-01', 'UPI RENT JUNE', '-12000.00', '488000.00'], ['2026-06-03', 'NEFT CUSTOMER MH', '1180.00', '489180.00'], ['2026-06-05', 'SMS CHARGES', '-17.70', '489162.30']]);
    expect((await c.get(`${B}?asOf=2026-06-30`)).suggestions).toHaveLength(1);
    expect((await c.get('/vouchers')).length).toBe(before);
    expect((await latest())[0]).toMatchObject({ outcome: 'imported', detail: '3 new lines added.' });
  });

  it('reads each email once, and adds only new lines when statements overlap across formats', async () => {
    const m = email({ to: address, file: ['a.pdf', 'application/pdf', await pdf(ROWS, 'ABCD1234')] });
    await deliver(m); expect(await deliver(m)).toMatchObject({ checked: 0 });
    const more: Row[] = ROWS.map((r): Row => [r[0], `${r[1]} /REF`, r[2], r[3], r[4]]).concat([['09/06/2026', 'INTEREST', '', '10.00', '4,89,172.30']]);
    await deliver(email({ to: address, file: ['a.csv', 'text/csv', csv(more)] }));
    expect(await lines()).toHaveLength(4);
    expect((await latest()).find((x: any) => x.detail.startsWith('1 new'))).toMatchObject({ detail: '1 new lines added, 3 already there.' });
  });

  it('holds what it cannot trust or read, says why, and imports none of it', async () => {
    const bad: Row[] = [ROWS[0], ['03/06/2026', 'X', '', '1,180.00', '9.00'], ROWS[2]];
    const why = async (m: Buffer) => { const t = `s${Math.random()}`; await deliver(Buffer.from(m.toString('latin1').replace('Subject: Your statement', `Subject: ${t}`), 'latin1')); return (await latest()).find((x: any) => x.subject === t); };
    const file = (b: Buffer): [string, string, Buffer] => ['s.pdf', 'application/pdf', b];
    const held: [Buffer, string][] = [
      [email({ to: address, text: 'Click to view your statement: https://bank.test/x' }), 'no statement file'],
      [email({ to: address, from: 'thief@evil.test', file: ['s.csv', 'text/csv', csv(ROWS)] }), 'not on this account'],
      [email({ to: address, from: 'x@nothdfcbank.net', file: ['s.csv', 'text/csv', csv(ROWS)] }), 'not on this account'],
      [email({ to: address, auth: 'dkim=fail; spf=fail', file: ['s.csv', 'text/csv', csv(ROWS)] }), 'could not confirm'],
      [email({ to: address, file: file(await pdf(ROWS, 'other')) }), 'password does not open'],
      [email({ to: address, file: file(await pdf(bad, 'ABCD1234')) }), 'does not add up'],
      [email({ to: address, file: file(await pdf(ROWS, 'ABCD1234', '9999')) }), 'account ending 4321'],
      [email({ to: address, file: ['s.csv', 'text/csv', csv(ROWS, 'Account 9999')] }), 'account ending 4321'],
      [email({ to: address, from: 'forwarding-noreply@google.com', text: 'Confirmation code: 123456789' }), '123456789'],
    ];
    for (const [m, text] of held) expect(await why(m)).toMatchObject({ outcome: 'attention', detail: expect.stringContaining(text) });
    expect(await lines()).toEqual([]);
  });

  it('only reaches the account the address belongs to, and a person checking sees only their own', async () => {
    const other = await buildGstCo(app);
    const theirs = (await http(app).put(`${other.base}/bank/${other.L.bank}/mail`).set(other.auth).send({ senders: ['hdfcbank.net'] })).body.data.address;
    box.box = [{ raw: email({ to: theirs, file: ['s.csv', 'text/csv', csv(ROWS)] }), seen: false }, { raw: email({ to: address, file: ['s.csv', 'text/csv', csv(ROWS)] }), seen: false }, { raw: email({ to: 'statements@fileit.test' }), seen: false }];
    expect((await c.send(`${B}/mail/check`)).body.data).toMatchObject({ checked: 1, imported: 1 });
    expect(box.box.map((m) => m.seen)).toEqual([false, true, true]);
    expect((await other.get(`/bank/${other.L.bank}?asOf=2026-06-30`)).lines).toEqual([]);
    await job();
    expect((await other.get(`/bank/${other.L.bank}?asOf=2026-06-30`)).lines).toHaveLength(3);
    expect(await lines()).toHaveLength(3);
  });

  it('keeps the password secret', async () => {
    const shown = JSON.stringify(await c.get(`${B}/mail`)) + JSON.stringify(await c.get('/edit-log?limit=50'));
    expect(shown).not.toContain('ABCD1234'); expect(shown).toContain('"hasPassword":true');
    const orgId = (await http(app).get('/api/v1/me').set(c.auth)).body.data.orgId;
    const { rows } = await withOrgTx(app.get(DB), orgId, (tx) => sql<{ p: string }>`select file_password as p from bank_feeds where ledger_id = ${c.L.bank}`.execute(tx));
    expect(rows[0].p).not.toContain('ABCD1234'); expect(unseal(rows[0].p, c.L.bank)).toBe('ABCD1234');
    expect(() => unseal(seal('x', 'a'), 'b')).toThrow();
    expect((await put({ senders: ['hdfcbank.net'] })).body.data.hasPassword).toBe(true);
    expect((await put({ senders: ['hdfcbank.net'], password: null })).body.data.hasPassword).toBe(false);
  });

  it('refuses the job without its secret, public mail domains, and a switched-off address', async () => {
    expect((await job('wrong')).status).toBe(401);
    expect((await http(app).get('/api/v1/jobs/bank-mail')).status).toBe(401);
    for (const s of ['gmail.com', 'not an address', '']) expect((await put({ senders: [s] })).body.error.field).toBe('senders');
    expect((await put({ senders: ['me@gmail.com'] })).status).toBe(200);
    expect((await http(app).delete(`${c.base}${B}/mail`).set(c.auth)).body.data).toEqual({ available: true, on: false });
    expect(await deliver(email({ to: address, file: ['s.csv', 'text/csv', csv(ROWS)] }))).toMatchObject({ checked: 0 });
    expect(await lines()).toEqual([]);
  });

  it('takes the same files by upload, for emails that only carry a link', async () => {
    const up = (b: Buffer, type: string, pw?: string) => { const r = http(app).post(`${c.base}${B}/statement-file`).set(c.auth).set('Content-Type', type); return (pw ? r.set('X-File-Password', encodeURIComponent(pw)) : r).send(b); };
    expect((await up(await pdf(ROWS, 'típ#1'), 'application/pdf', 'nope')).body.error).toMatchObject({ code: 'STATEMENT_UNREADABLE', field: 'file' });
    expect((await up(await pdf(ROWS, 'ABCD1234'), 'application/pdf')).body.data).toEqual({ added: 3, skipped: 0 });
    expect((await up(csv(ROWS), 'text/csv')).body.data).toEqual({ added: 0, skipped: 3 });
    expect((await up(Buffer.from('<html>'), 'application/octet-stream')).body.error.code).toBe('STATEMENT_UNREADABLE');
  });
});
