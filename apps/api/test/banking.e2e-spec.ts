import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { Kysely, PostgresDialect, sql } from 'kysely';
import { Pool } from 'pg';
import type { DB as Schema } from '../src/db/schema';
import { buildGstCo } from './fixtures/gst-co';
import { createApp, http } from './helpers';

let app: INestApplication;
beforeAll(async () => { app = await createApp(); });
afterAll(() => app.close());

const LINES = [
  { date: '2026-05-21', description: 'NEFT CUSTOMER MH', ref: 'N1', amount: '118000.00', balance: '618000.00' },
  { date: '2026-05-23', description: 'CASH DEP', ref: '', amount: '5000.00', balance: '623000.00' },
  { date: '2026-05-25', description: 'CHQ PAID', ref: '000004417', amount: '-25000.00', balance: '598000.00' },
  { date: '2026-05-31', description: 'CHARGES', ref: '', amount: '-590.00', balance: '597410.00' },
];

describe('bank reconciliation, worked by hand', () => {
  let c: Awaited<ReturnType<typeof buildGstCo>>, p1Entry: string, p1: string, p2: string, r2: string, r3: string;
  const view = (asOf = '2026-05-31') => c.get(`/bank/${c.L.bank}?asOf=${asOf}`);
  const entry = async (voucherId: string) => (await view()).entries.find((e: any) => e.voucherId === voucherId).id as string;
  const lineOf = async (amount: string) => (await view()).lines.find((l: any) => l.amount === amount).id as string;
  const tick = async () => (await c.get('/dashboard/liquidity')).rows.find((r: any) => r.ledgerId === c.L.bank).reconciled;
  beforeAll(async () => {
    c = await buildGstCo(app);
    await c.voucher('receipt', '2026-05-20', [{ ledgerId: c.L.bank, dr: '118000.00' }, { ledgerId: c.L.customer, cr: '118000.00' }]);
    p1 = (await c.voucher('payment', '2026-05-21', [{ ledgerId: c.L.rent, dr: '25000.00' }, { ledgerId: c.L.bank, cr: '25000.00', instrumentNo: '4417' }])).id;
    r2 = (await c.voucher('receipt', '2026-05-22', [{ ledgerId: c.L.bank, dr: '3000.00' }, { ledgerId: c.L.local, cr: '3000.00' }])).id;
    r3 = (await c.voucher('receipt', '2026-05-22', [{ ledgerId: c.L.bank, dr: '2000.00' }, { ledgerId: c.L.local, cr: '2000.00' }])).id;
  });

  it('imports a statement once; an overlapping file adds only what is new', async () => {
    expect(await c.ok(`/bank/${c.L.bank}/statement`, { lines: LINES })).toEqual({ added: 4, skipped: 0 });
    const more = [...LINES, { date: '2026-05-31', description: 'INTEREST', ref: '', amount: '50.00', balance: '597460.00' }];
    expect(await c.ok(`/bank/${c.L.bank}/statement`, { lines: more })).toEqual({ added: 1, skipped: 4 });
  });
  it('refuses a statement whose balances or order are wrong', async () => {
    const off = LINES.map((l, i) => (i === 2 ? { ...l, balance: '598100.00' } : l));
    expect((await c.send(`/bank/${c.L.bank}/statement`, { lines: off })).body.error).toMatchObject({ code: 'STATEMENT_BALANCE', message: "Line 3: the balance doesn't follow from the line before." });
    expect((await c.send(`/bank/${c.L.bank}/statement`, { lines: [LINES[1], LINES[0]] })).body.error.code).toBe('STATEMENT_ORDER');
    expect((await c.send(`/bank/${c.L.rent}/statement`, { lines: LINES })).status).toBe(404);
  });
  it('suggests one-to-one matches: the cheque by its number, the transfer by amount', async () => {
    const v = await view();
    p1Entry = await entry(p1);
    const by = (amount: string) => v.suggestions.find((s: any) => s.lineId === v.lines.find((l: any) => l.amount === amount).id);
    expect(by('-25000.00')).toMatchObject({ entryId: await entry(p1), byRef: true });
    expect(by('118000.00')).toMatchObject({ byRef: false, days: 1 });
    expect(v.suggestions).toHaveLength(2); // the 5,000 deposit is two receipts; charges and interest aren't in the books
    await c.ok(`/bank/${c.L.bank}/match`, { matches: v.suggestions.map((s: any) => ({ lineId: s.lineId, entryIds: [s.entryId] })) });
  });
  it('one deposit can match two receipts, but only if they add up exactly', async () => {
    const line = await lineOf('5000.00');
    const bad = await c.send(`/bank/${c.L.bank}/match`, { matches: [{ lineId: line, entryIds: [await entry(r2)] }] });
    expect(bad.body.error).toMatchObject({ code: 'MATCH_MISMATCH', message: 'The entries add up to ₹3,000.00; the statement line is ₹5,000.00.' });
    await c.ok(`/bank/${c.L.bank}/match`, { matches: [{ lineId: line, entryIds: [await entry(r2), await entry(r3)] }] });
    expect((await view()).entries).toEqual([]);
  });
  it('BRS: 5,98,000 in books, bank charges and interest missing, statement 5,97,460, difference nil', async () => {
    const r = (await view()).brs;
    expect(r).toMatchObject({ books: '598000.00', effect: { uncleared: '0.00', early: '0.00', missing: '-540.00' }, bank: '597460.00', statement: '597460.00', difference: '0.00' });
  });
  it('a cheque not yet presented is added back', async () => {
    p2 = (await c.voucher('payment', '2026-05-30', [{ ledgerId: c.L.rent, dr: '7000.00' }, { ledgerId: c.L.bank, cr: '7000.00' }])).id;
    expect((await view()).brs).toMatchObject({ books: '591000.00', effect: { uncleared: '7000.00', missing: '-540.00' }, bank: '597460.00', difference: '0.00' });
  });
  it('lines missing from the books are entered and matched in one step; then the account can be marked reconciled', async () => {
    expect((await c.send(`/bank/${c.L.bank}/reconciled`, { date: '2026-05-31' })).body.error.code).toBe('NOT_RECONCILED');
    const charges = await c.led('Bank Charges', 'Indirect Expenses'), interest = await c.led('Bank Interest', 'Indirect Incomes');
    const a = await c.ok(`/bank/lines/${await lineOf('-590.00')}/voucher`, { ledgerId: charges });
    const b = await c.ok(`/bank/lines/${await lineOf('50.00')}/voucher`, { ledgerId: interest });
    expect([a.number, b.number]).toEqual(['PY/0003', 'RC/0004']);
    expect((await view()).brs).toMatchObject({ books: '590460.00', effect: { uncleared: '7000.00', missing: '0.00' }, bank: '597460.00', difference: '0.00' });
    expect(await tick()).toBe(false);
    expect(await c.ok(`/bank/${c.L.bank}/reconciled`, { date: '2026-05-31' })).toEqual({ reconciledUpto: '2026-05-31' });
    expect(await tick()).toBe(true);
  });
  it('a reconciled voucher cannot change until the match is undone; the tick goes while it is undone', async () => {
    const put = () => http(app).put(`${c.base}/vouchers/${p1}`).set(c.auth).set('If-Match', '1').send({ voucherTypeId: c.type('payment'), date: '2026-05-21', lines: [{ ledgerId: c.L.rent, dr: '25001.00' }, { ledgerId: c.L.bank, cr: '25001.00' }] });
    expect((await put()).body.error.code).toBe('VOUCHER_RECONCILED');
    expect((await http(app).post(`${c.base}/vouchers/${p1}/cancel`).set(c.auth)).body.error.code).toBe('VOUCHER_RECONCILED');
    const line = (await view()).matched.find((m: any) => m.amount === '-25000.00').id;
    expect((await http(app).delete(`${c.base}/bank/lines/${line}`).set(c.auth)).body.error.code).toBe('ALREADY_MATCHED');
    await c.ok(`/bank/lines/${line}/unmatch`, {});
    expect((await view()).brs).toMatchObject({ effect: { uncleared: '32000.00', missing: '-25000.00' }, difference: '0.00' });
    expect(await tick()).toBe(false);
    await c.ok(`/bank/${c.L.bank}/match`, { matches: [{ lineId: line, entryIds: [await entry(p1)] }] });
    expect(await tick()).toBe(true);
  });
  it('bank dates by hand for entries with no statement line', async () => {
    const e = await entry(p2);
    await c.ok(`/bank/${c.L.bank}/clear`, { entryIds: [e], bankDate: '2026-06-03' });
    const v = await view('2026-06-05');
    expect(v.byHand).toEqual([expect.objectContaining({ id: e, bankDate: '2026-06-03', amount: '-7000.00' })]);
    expect(v.brs.effect.uncleared).toBe('0.00');
    expect((await view()).brs.effect.uncleared).toBe('7000.00'); // on 31 May it wasn't through yet
    expect((await c.send(`/bank/${c.L.bank}/clear`, { entryIds: [p1Entry], bankDate: '2026-06-03' })).body.error.code).toBe('ALREADY_MATCHED');
    await c.ok(`/bank/${c.L.bank}/clear`, { entryIds: [e], bankDate: null });
    expect((await view()).entries.map((x: any) => x.id)).toEqual([e]);
  });
  it('a deposit through the bank before it is entered in the books counts on the bank side', async () => {
    const more = [...LINES, { date: '2026-05-31', description: 'INTEREST', ref: '', amount: '50.00', balance: '597460.00' }, { date: '2026-05-31', description: 'DEPOSIT', ref: '', amount: '1000.00', balance: '598460.00' }];
    expect(await c.ok(`/bank/${c.L.bank}/statement`, { lines: more })).toEqual({ added: 1, skipped: 5 });
    const late = (await c.voucher('receipt', '2026-06-02', [{ ledgerId: c.L.bank, dr: '1000.00' }, { ledgerId: c.L.local, cr: '1000.00' }])).id;
    const line = await lineOf('1000.00'), lateE = await entry(late);
    await c.ok(`/bank/${c.L.bank}/clear`, { entryIds: [await entry(p2)], bankDate: '2026-06-01' });
    expect((await c.send(`/bank/${c.L.bank}/match`, { matches: [{ lineId: line, entryIds: [lateE] }] })).status).toBe(200);
    expect((await c.send(`/bank/${c.L.bank}/match`, { matches: [{ lineId: line, entryIds: [lateE] }] })).body.error.code).toBe('ALREADY_MATCHED');
    const r = (await view()).brs;
    expect(r).toMatchObject({ books: '590460.00', effect: { uncleared: '7000.00', early: '1000.00', missing: '0.00' }, bank: '598460.00', statement: '598460.00', difference: '0.00' });
  });
  it('a matched entry or one cleared by hand cannot be matched again', async () => {
    await c.ok(`/bank/${c.L.bank}/statement`, { lines: [{ date: '2026-06-04', description: 'CHQ', ref: '', amount: '-7000.00', balance: '591460.00' }] });
    const line = await lineOf('-7000.00');
    const p2e = (await c.get(`/bank/${c.L.bank}?asOf=2026-06-05`)).byHand.find((x: any) => x.amount === '-7000.00').id;
    expect((await c.send(`/bank/${c.L.bank}/match`, { matches: [{ lineId: line, entryIds: [p2e] }] })).body.error.code).toBe('ALREADY_CLEARED');
    await c.ok(`/bank/${c.L.bank}/clear`, { entryIds: [p2e], bankDate: null });
    await c.ok(`/bank/${c.L.bank}/match`, { matches: [{ lineId: line, entryIds: [p2e] }] });
  });
  it('books health notices a broken match or a statement that no longer agrees', async () => {
    const admin = new Kysely<Schema>({ dialect: new PostgresDialect({ pool: new Pool({ connectionString: process.env.DATABASE_URL_MIGRATOR }) }) });
    const failing = async () => (await c.get('/reports/health?asOf=2026-06-30')).filter((x: any) => !x.ok).map((x: any) => x.id);
    try {
      const e = (await admin.selectFrom('bank_matches').select('entry_id').where('company_id', '=', c.companyId).executeTakeFirstOrThrow()).entry_id;
      // Voucher entries can only be touched inside an organisation's context (the balance trigger insists).
      const org = (await admin.selectFrom('companies').select('org_id').where('id', '=', c.companyId).executeTakeFirstOrThrow()).org_id;
      const setDate = (d: any) => admin.transaction().execute(async (tx) => {
        await sql`select set_config('app.org_id', ${org}, true)`.execute(tx);
        await tx.updateTable('voucher_entries').set({ bank_date: d }).where('id', '=', e).execute();
      });
      await setDate('2020-01-01');
      expect(await failing()).toEqual(['bank_matches']);
      await setDate(sql`(select s.txn_date from bank_statement_lines s join bank_matches m on m.line_id = s.id where m.entry_id = ${e})`);
      const last = await admin.selectFrom('bank_statement_lines').select(['id', 'balance']).where('company_id', '=', c.companyId).orderBy('seq', 'desc').executeTakeFirstOrThrow();
      await admin.updateTable('bank_statement_lines').set({ balance: '1.00' }).where('id', '=', last.id).execute();
      expect(await failing()).toEqual(['bank_statement']);
      await admin.updateTable('bank_statement_lines').set({ balance: last.balance }).where('id', '=', last.id).execute();
      expect(await failing()).toEqual([]);
    } finally { await admin.destroy(); }
  });
  it('every books-health check agrees, including the bank', async () => {
    const all = await c.all('2026-06-30');
    expect(all.find((x) => x.id === 'bank_statement')).toMatchObject({ ok: true });
    expect(all.find((x) => x.id === 'bank_matches')).toMatchObject({ ok: true });
  });
  it('another organisation sees none of it', async () => {
    const o = await buildGstCo(app);
    expect((await http(app).get(`${o.base}/bank/${c.L.bank}`).set(o.auth)).status).toBe(404);
    expect((await http(app).get(`${c.base}/bank/${c.L.bank}`).set(o.auth)).status).toBe(404);
    expect((await o.send(`/bank/lines/${(await view()).matched[0].id}/unmatch`, {})).status).toBe(404);
    expect((await o.send(`/bank/lines/${(await view()).matched[0].id}/voucher`, { ledgerId: o.L.rent }, randomUUID())).status).toBe(404);
  });
});
