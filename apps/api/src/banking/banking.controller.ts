import { Body, Controller, Delete, Get, Headers, HttpCode, Inject, Param, Post, Query } from '@nestjs/common';
import { balanceBreak, lineKeys, parseMoney, suggestMatches, toMoneyString } from '@bahi/shared';
import { createHash } from 'crypto';
import { Kysely, sql, Transaction } from 'kysely';
import { recordEdit } from '../audit/edit-log';
import { Ctx, Requires, RequestCtx } from '../auth/current';
import { AppError } from '../common/app-error';
import { asOfOf, isoDate, UUID } from '../common/validate';
import { DB } from '../db/database';
import { withOrgTx } from '../db/tx';
import { PostingService } from '../vouchers/posting.service';
import { inr } from '../vouchers/rules';
import { brs, isReconciled } from './banking.service';

type Tx = Transaction<DB>;
const notFound = (m = 'Not found.') => new AppError('NOT_FOUND', m, 404);
const bad = (m: string, f?: string) => new AppError('BAD_REQUEST', m, 400, f);
const ymd = (c: string) => sql<string>`to_char(${sql.ref(c)}, 'YYYY-MM-DD')`;
const uuid = (v: unknown) => { if (typeof v !== 'string' || !UUID.test(v)) throw notFound(); return v; };
const ids = (v: unknown, f: string) => {
  if (!Array.isArray(v) || !v.length || v.length > 500) throw bad('Choose the book entries.', f);
  return [...new Set(v.map(uuid))];
};

@Controller('companies/:companyId/bank')
export class BankingController {
  constructor(@Inject(DB) private readonly db: Kysely<DB>, private readonly posting: PostingService) {}

  private async bank(tx: Tx, ctx: RequestCtx, ledgerId: string) {
    const l = await tx.selectFrom('ledgers as l').innerJoin('groups as g', 'g.id', 'l.group_id')
      .select(['l.id', 'l.name', ymd('l.reconciled_upto').as('reconciledUpto')])
      .where('l.id', '=', uuid(ledgerId)).where('l.company_id', '=', ctx.companyId!).where('g.behaves_as', '=', 'bank').executeTakeFirst();
    if (!l) throw notFound('Choose a bank account.');
    return l;
  }
  private async line(tx: Tx, ctx: RequestCtx, lineId: string) {
    const l = await tx.selectFrom('bank_statement_lines').select(['id', 'ledger_id', 'amount', 'description', ymd('txn_date').as('date')])
      .where('id', '=', uuid(lineId)).where('company_id', '=', ctx.companyId!).executeTakeFirst();
    if (!l) throw notFound();
    const m = await tx.selectFrom('bank_matches').select('entry_id').where('line_id', '=', l.id).execute();
    return { ...l, entryIds: m.map((x) => x.entry_id) };
  }

  @Get(':ledgerId') @Requires('voucher.alter_any', 'report.view')
  view(@Ctx() ctx: RequestCtx, @Param('ledgerId') ledgerId: string, @Query('asOf') asOf?: string) {
    const d = asOfOf(asOf), c = ctx.companyId!;
    return withOrgTx(this.db, ctx.orgId, async (tx) => {
      const ledger = await this.bank(tx, ctx, ledgerId);
      const other = sql`coalesce(v.narration, (select string_agg(l.name, ', ' order by o.line_no) from voucher_entries o join ledgers l on l.id = o.ledger_id
        where o.voucher_id = v.id and o.id <> e.id))`;
      const lines = (await sql<{ id: string; date: string; description: string | null; ref: string | null; amount: string; balance: string | null }>`
        select s.id, to_char(s.txn_date, 'YYYY-MM-DD') as date, s.description, s.ref, s.amount::text as amount, s.balance::text as balance
        from bank_statement_lines s where s.company_id = ${c} and s.ledger_id = ${ledger.id} and not exists (select 1 from bank_matches m where m.line_id = s.id)
        order by s.txn_date, s.seq`.execute(tx)).rows;
      const entries = (await sql<{ id: string; date: string; amount: string; ref: string | null; label: string; voucherId: string; text: string | null }>`
        select e.id, to_char(v.date, 'YYYY-MM-DD') as date, e.amount::text as amount, e.instrument_no as ref, vt.name || ' ' || v.number as label, v.id as "voucherId", ${other} as text
        from voucher_entries e join vouchers v on v.id = e.voucher_id join voucher_types vt on vt.id = v.voucher_type_id
        where e.company_id = ${c} and e.ledger_id = ${ledger.id} and v.status = 'active' and e.bank_date is null order by v.date, v.created_at`.execute(tx)).rows;
      const matched = (await sql`
        select s.id, to_char(s.txn_date, 'YYYY-MM-DD') as date, s.description, s.amount::text as amount, string_agg(vt.name || ' ' || v.number, ', ' order by v.date) as vouchers
        from bank_statement_lines s join bank_matches m on m.line_id = s.id join voucher_entries e on e.id = m.entry_id join vouchers v on v.id = e.voucher_id
          join voucher_types vt on vt.id = v.voucher_type_id
        where s.company_id = ${c} and s.ledger_id = ${ledger.id} group by s.id order by s.txn_date desc, s.seq desc limit 40`.execute(tx)).rows;
      const byHand = (await sql`
        select e.id, to_char(v.date, 'YYYY-MM-DD') as date, to_char(e.bank_date, 'YYYY-MM-DD') as "bankDate", e.amount::text as amount, vt.name || ' ' || v.number as label, ${other} as text
        from voucher_entries e join vouchers v on v.id = e.voucher_id join voucher_types vt on vt.id = v.voucher_type_id
        where e.company_id = ${c} and e.ledger_id = ${ledger.id} and v.status = 'active' and e.bank_date is not null
          and not exists (select 1 from bank_matches m where m.entry_id = e.id) order by e.bank_date desc limit 40`.execute(tx)).rows;
      return { ledger, lines, entries, matched, byHand, suggestions: suggestMatches(lines, entries), brs: await brs(tx, c, ledger.id, d) };
    });
  }

  @Get(':ledgerId/brs') @Requires('voucher.alter_any', 'report.view')
  reconciliation(@Ctx() ctx: RequestCtx, @Param('ledgerId') ledgerId: string, @Query('asOf') asOf?: string) {
    const d = asOfOf(asOf);
    return withOrgTx(this.db, ctx.orgId, async (tx) => brs(tx, ctx.companyId!, (await this.bank(tx, ctx, ledgerId)).id, d));
  }

  /** Lines oldest first. Lines already imported (same date, amount, reference, text, balance and position in the day) are skipped. */
  @Post(':ledgerId/statement') @HttpCode(200) @Requires('voucher.alter_any')
  import(@Ctx() ctx: RequestCtx, @Param('ledgerId') ledgerId: string, @Body() b: any) {
    if (!Array.isArray(b?.lines) || !b.lines.length || b.lines.length > 5000) throw bad('Send between 1 and 5,000 statement lines.', 'lines');
    const lines = b.lines.map((l: any, i: number) => {
      const f = `lines[${i}]`;
      const money = (v: unknown, k: string) => {
        try { return parseMoney(v as string); } catch { throw new AppError('INVALID_AMOUNT', `Line ${i + 1}: enter an amount like 1234.50.`, 400, `${f}.${k}`); }
      };
      const amount = money(l?.amount, 'amount');
      if (amount.isZero()) throw new AppError('INVALID_AMOUNT', `Line ${i + 1} has no amount.`, 400, `${f}.amount`);
      const text = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
      return {
        date: isoDate(l?.date, `${f}.date`), description: text(l.description, 500), ref: text(l.ref, 100), amount: toMoneyString(amount),
        balance: l.balance == null || l.balance === '' ? null : toMoneyString(money(l.balance, 'balance')),
      };
    });
    for (let i = 1; i < lines.length; i++) if (lines[i].date < lines[i - 1].date) throw new AppError('STATEMENT_ORDER', 'Send statement lines oldest first.', 400, 'lines');
    const at = balanceBreak(lines);
    if (at >= 0) throw new AppError('STATEMENT_BALANCE', `Line ${at + 1}: the balance doesn't follow from the line before.`, 400, 'lines');
    const keys = lineKeys(lines).map((k) => createHash('sha256').update(k).digest());
    return withOrgTx(this.db, ctx.orgId, async (tx) => {
      const ledger = await this.bank(tx, ctx, ledgerId);
      const r = await tx.insertInto('bank_statement_lines').values(lines.map((l: typeof lines[0], i: number) => ({
        org_id: ctx.orgId, company_id: ctx.companyId!, ledger_id: ledger.id, txn_date: l.date, description: l.description || null, ref: l.ref || null,
        amount: l.amount, balance: l.balance, line_key: keys[i], imported_by: ctx.userId,
      }))).onConflict((oc) => oc.columns(['ledger_id', 'line_key']).doNothing()).returning('id').execute();
      if (r.length) {
        await recordEdit(tx, ctx, { companyId: ctx.companyId!, entity: 'bank', entityId: ledger.id, action: 'create', after: { statementLines: r.length, from: lines[0].date, to: lines[lines.length - 1].date } });
      }
      return { added: r.length, skipped: lines.length - r.length };
    });
  }

  /** Each statement line to one or more book entries of the same account that add up to it exactly. */
  @Post(':ledgerId/match') @HttpCode(200) @Requires('voucher.alter_any')
  match(@Ctx() ctx: RequestCtx, @Param('ledgerId') ledgerId: string, @Body() b: any) {
    if (!Array.isArray(b?.matches) || !b.matches.length || b.matches.length > 1000) throw bad('Send what to match.', 'matches');
    return withOrgTx(this.db, ctx.orgId, async (tx) => {
      await this.posting.lockCompany(tx, ctx);
      const ledger = await this.bank(tx, ctx, ledgerId);
      for (const [i, m] of (b.matches as any[]).entries()) {
        const line = await this.line(tx, ctx, m?.lineId), es = ids(m?.entryIds, `matches[${i}].entryIds`);
        if (line.ledger_id !== ledger.id) throw notFound();
        if (line.entryIds.length) throw new AppError('ALREADY_MATCHED', 'This statement line is already matched.', 409);
        const rows = await tx.selectFrom('voucher_entries as e').innerJoin('vouchers as v', 'v.id', 'e.voucher_id').select(['e.id', 'e.amount', 'e.bank_date', 'v.status'])
          .where('e.id', 'in', es).where('e.ledger_id', '=', ledger.id).where('e.company_id', '=', ctx.companyId!).forUpdate().execute();
        if (rows.length !== es.length || rows.some((e) => e.status !== 'active')) throw notFound('A chosen entry is not in this bank account.');
        if (rows.some((e) => e.bank_date)) throw new AppError('ALREADY_CLEARED', 'A chosen entry is already cleared. Undo that first.', 409);
        const sum = rows.reduce((a, e) => a.plus(parseMoney(e.amount)), parseMoney('0'));
        if (!sum.eq(parseMoney(line.amount))) {
          throw new AppError('MATCH_MISMATCH', `The entries add up to ${inr(toMoneyString(sum))}; the statement line is ${inr(line.amount)}.`, 400, `matches[${i}]`);
        }
        await tx.insertInto('bank_matches').values(es.map((entry_id) => ({ org_id: ctx.orgId, company_id: ctx.companyId!, line_id: line.id, entry_id }))).execute();
        await this.posting.setBankDate(tx, ctx, es, line.date);
      }
      await recordEdit(tx, ctx, { companyId: ctx.companyId!, entity: 'bank', entityId: ledger.id, action: 'alter', after: { matched: b.matches } });
      return { matched: b.matches.length };
    });
  }

  @Post('lines/:lineId/unmatch') @HttpCode(200) @Requires('voucher.alter_any')
  unmatch(@Ctx() ctx: RequestCtx, @Param('lineId') lineId: string) {
    return withOrgTx(this.db, ctx.orgId, async (tx) => {
      await this.posting.lockCompany(tx, ctx);
      const line = await this.line(tx, ctx, lineId);
      if (!line.entryIds.length) throw new AppError('NOT_MATCHED', 'This statement line is not matched.', 409);
      await tx.deleteFrom('bank_matches').where('line_id', '=', line.id).execute();
      await this.posting.setBankDate(tx, ctx, line.entryIds, null);
      await recordEdit(tx, ctx, { companyId: ctx.companyId!, entity: 'bank', entityId: line.ledger_id, action: 'alter', before: { lineId: line.id, entryIds: line.entryIds } });
      return { lineId: line.id };
    });
  }

  @Delete('lines/:lineId') @Requires('voucher.alter_any')
  remove(@Ctx() ctx: RequestCtx, @Param('lineId') lineId: string) {
    return withOrgTx(this.db, ctx.orgId, async (tx) => {
      const line = await this.line(tx, ctx, lineId);
      if (line.entryIds.length) throw new AppError('ALREADY_MATCHED', 'Undo the match before removing this line.', 409);
      await tx.deleteFrom('bank_statement_lines').where('id', '=', line.id).execute();
      await recordEdit(tx, ctx, { companyId: ctx.companyId!, entity: 'bank', entityId: line.ledger_id, action: 'delete', before: line });
      return { lineId: line.id };
    });
  }

  /** Bank dates typed by hand, for entries with no statement line. A null date un-clears them. */
  @Post(':ledgerId/clear') @HttpCode(200) @Requires('voucher.alter_any')
  clear(@Ctx() ctx: RequestCtx, @Param('ledgerId') ledgerId: string, @Body() b: any) {
    const date = b?.bankDate == null ? null : isoDate(b.bankDate, 'bankDate'), es = ids(b?.entryIds, 'entryIds');
    return withOrgTx(this.db, ctx.orgId, async (tx) => {
      await this.posting.lockCompany(tx, ctx);
      const ledger = await this.bank(tx, ctx, ledgerId);
      const rows = await tx.selectFrom('voucher_entries as e').innerJoin('vouchers as v', 'v.id', 'e.voucher_id').select(['e.id', 'v.status'])
        .where('e.id', 'in', es).where('e.ledger_id', '=', ledger.id).where('e.company_id', '=', ctx.companyId!).execute();
      if (rows.length !== es.length || rows.some((e) => e.status !== 'active')) throw notFound('A chosen entry is not in this bank account.');
      if (await tx.selectFrom('bank_matches').select('entry_id').where('entry_id', 'in', es).executeTakeFirst()) {
        throw new AppError('ALREADY_MATCHED', 'An entry is matched to a statement line. Undo that match instead.', 409);
      }
      await this.posting.setBankDate(tx, ctx, es, date);
      await recordEdit(tx, ctx, { companyId: ctx.companyId!, entity: 'bank', entityId: ledger.id, action: 'alter', after: { entryIds: es, bankDate: date } });
      return { cleared: es.length };
    });
  }

  /** Enters a statement line the books don't have (bank charges, interest, a receipt) and matches it in one step. */
  @Post('lines/:lineId/voucher') @HttpCode(201) @Requires('voucher.alter_any')
  fromLine(@Ctx() ctx: RequestCtx, @Param('lineId') lineId: string, @Body() b: any, @Headers('idempotency-key') key?: string) {
    if (!key || !UUID.test(key)) throw new AppError('IDEMPOTENCY_KEY_REQUIRED', 'Missing Idempotency-Key header.', 400);
    const otherId = uuid(b?.ledgerId);
    const narration = typeof b?.narration === 'string' && b.narration.trim() ? b.narration.trim().slice(0, 1000) : undefined;
    return withOrgTx(this.db, ctx.orgId, async (tx) => {
      const co = await this.posting.lockCompany(tx, ctx);
      const seen = await tx.selectFrom('vouchers').select(['id', 'number']).where('company_id', '=', ctx.companyId!).where('idempotency_key', '=', key).executeTakeFirst();
      if (seen) return { voucherId: seen.id, number: seen.number };
      const line = await this.line(tx, ctx, lineId);
      if (line.entryIds.length) throw new AppError('ALREADY_MATCHED', 'This statement line is already matched.', 409);
      const bank = await this.bank(tx, ctx, line.ledger_id);
      const other = await tx.selectFrom('ledgers as l').innerJoin('groups as g', 'g.id', 'l.group_id').select(['l.id', 'g.behaves_as'])
        .where('l.id', '=', otherId).where('l.company_id', '=', ctx.companyId!).where('l.active', '=', true).executeTakeFirst();
      if (!other || other.id === bank.id) throw new AppError('LEDGER_NOT_FOUND', 'Choose the other ledger.', 404, 'ledgerId');
      const amount = parseMoney(line.amount);
      const base = other.behaves_as === 'bank' || other.behaves_as === 'cash' ? 'contra' : amount.gt(0) ? 'receipt' : 'payment';
      const type = await tx.selectFrom('voucher_types').select('id').where('company_id', '=', ctx.companyId!).where('base_type', '=', base)
        .where('numbering', '=', 'auto').where('source_app_id', 'is', null).orderBy('name').executeTakeFirstOrThrow();
      const v = await this.posting.postDraft(tx, ctx, co, {
        typeId: type.id, date: line.date, narration: narration ?? line.description ?? undefined, mode: 'accounting', idempotencyKey: key,
        lines: () => [{ ledgerId: bank.id, signed: toMoneyString(amount) }, { ledgerId: other.id, signed: toMoneyString(amount.neg()) }],
      });
      const e = await tx.selectFrom('voucher_entries').select('id').where('voucher_id', '=', v.id).where('ledger_id', '=', bank.id).executeTakeFirstOrThrow();
      await tx.insertInto('bank_matches').values({ org_id: ctx.orgId, company_id: ctx.companyId!, line_id: line.id, entry_id: e.id }).execute();
      await this.posting.setBankDate(tx, ctx, [e.id], line.date);
      return { voucherId: v.id, number: v.number };
    });
  }

  @Post(':ledgerId/reconciled') @HttpCode(200) @Requires('voucher.alter_any')
  reconciled(@Ctx() ctx: RequestCtx, @Param('ledgerId') ledgerId: string, @Body() b: any) {
    const date = isoDate(b?.date, 'date');
    return withOrgTx(this.db, ctx.orgId, async (tx) => {
      const ledger = await this.bank(tx, ctx, ledgerId);
      if (!(await isReconciled(tx, ctx.companyId!, ledger.id, date))) {
        throw new AppError('NOT_RECONCILED', "The bank and the books don't agree on this date yet.", 400, 'date');
      }
      await tx.updateTable('ledgers').set({ reconciled_upto: date }).where('id', '=', ledger.id).execute();
      await recordEdit(tx, ctx, { companyId: ctx.companyId!, entity: 'bank', entityId: ledger.id, action: 'alter', before: { reconciledUpto: ledger.reconciledUpto }, after: { reconciledUpto: date } });
      return { reconciledUpto: date };
    });
  }
}
