import { Body, Controller, Get, Inject, Post, Query } from '@nestjs/common';
import { fxValue, parseMoney, parseRate, splitDrCr, toMoneyString } from '@bahi/shared';
import { randomUUID } from 'crypto';
import { Kysely, sql, Transaction } from 'kysely';
import { recordEdit } from '../audit/edit-log';
import { Ctx, Requires, RequestCtx } from '../auth/current';
import { AppError } from '../common/app-error';
import { addDays, asOfOf, isoDate, str } from '../common/validate';
import { DB } from '../db/database';
import { withOrgTx } from '../db/tx';
import { ledgerBalances } from '../reports/balances';
import { PostingService } from '../vouchers/posting.service';
import { mapDbError, niceDate } from '../vouchers/rules';

type Tx = Transaction<DB>;
const ymd = (c: string) => sql<string>`to_char(${sql.ref(c)}, 'YYYY-MM-DD')`;
const drcr = (a: string) => (parseMoney(a).isZero() ? { dr: '', cr: '' } : splitDrCr(a));
const code = (v: unknown) => {
  if (typeof v !== 'string' || !/^[A-Z]{3}$/.test(v) || v === 'INR') throw new AppError('BAD_REQUEST', 'Enter a currency code like USD.', 400, 'currency');
  return v;
};

/** Exchange rates, what is held in other currencies, and revaluation at a closing date. */
@Controller('companies/:companyId/fx')
export class FxController {
  constructor(@Inject(DB) private readonly db: Kysely<DB>, private readonly posting: PostingService) {}

  private rates = (tx: Tx, ctx: RequestCtx) => tx.selectFrom('exchange_rates')
    .select(['id', 'currency', ymd('rate_date').as('date'), 'rate', 'source', 'created_at as createdAt']).where('company_id', '=', ctx.companyId!)
    .orderBy('rate_date', 'desc').orderBy('seq', 'desc');

  private latestRate = (tx: Tx, ctx: RequestCtx, currency: string, on: string) =>
    this.rates(tx, ctx).where('currency', '=', currency).where('rate_date', '<=', on).limit(1).executeTakeFirst();

  @Get('rates') @Requires('voucher.create', 'report.view')
  list(@Ctx() ctx: RequestCtx, @Query('currency') currency?: string) {
    const c = currency ? code(currency) : null;
    return withOrgTx(this.db, ctx.orgId, (tx) => (c ? this.rates(tx, ctx).where('currency', '=', c) : this.rates(tx, ctx)).limit(200).execute());
  }

  @Get('rates/latest') @Requires('voucher.create', 'report.view')
  latest(@Ctx() ctx: RequestCtx, @Query('currency') currency?: string, @Query('on') on?: string) {
    const c = code(currency), d = asOfOf(on);
    return withOrgTx(this.db, ctx.orgId, async (tx) => (await this.latestRate(tx, ctx, c, d)) ?? { rate: null });
  }

  /** Adds a rate. Saved rates are never changed: a correction is a newer rate for the same date. */
  @Post('rates') @Requires('voucher.create')
  add(@Ctx() ctx: RequestCtx, @Body() b: any) {
    const currency = code(b?.currency), date = isoDate(b?.date, 'date'), source = str(b, 'source', 100);
    try { parseRate(b?.rate); } catch (e) { throw new AppError('BAD_REQUEST', (e as Error).message, 400, 'rate'); }
    return withOrgTx(this.db, ctx.orgId, async (tx) => {
      const { id } = await tx.insertInto('exchange_rates').values({
        org_id: ctx.orgId, company_id: ctx.companyId!, currency, rate_date: date, rate: b.rate, source, created_by_user_id: ctx.userId,
      }).returning('id').executeTakeFirstOrThrow();
      const after = await this.rates(tx, ctx).where('id', '=', id).executeTakeFirstOrThrow();
      await recordEdit(tx, ctx, { companyId: ctx.companyId!, entity: 'exchange_rate', entityId: id, action: 'create', after });
      return after;
    });
  }

  @Get('exposure') @Requires('report.view')
  exposure(@Ctx() ctx: RequestCtx, @Query('asOf') asOf?: string) {
    const d = asOfOf(asOf);
    return withOrgTx(this.db, ctx.orgId, async (tx) => ({
      asOf: d,
      ledgers: (await this.positions(tx, ctx, d)).map((p) => ({
        ledgerId: p.id, name: p.name, currency: p.currency, fx: drcr(p.fx), booked: drcr(p.booked),
        rate: p.rate?.rate ?? null, rateDate: p.rate?.date ?? null, value: p.value === null ? null : drcr(p.value), difference: p.difference === null ? null : drcr(p.difference),
      })),
    }));
  }

  /**
   * Restates foreign balances at the closing rate: one journal on the date, and its reversal the next day, so the
   * difference stays unrealised and bills keep the rate they were booked at.
   */
  @Post('revaluations') @Requires('voucher.reverse')
  async revalue(@Ctx() ctx: RequestCtx, @Body() b: any) {
    const date = isoDate(b?.date, 'date'), next = addDays(date, 1);
    try {
      return await withOrgTx(this.db, ctx.orgId, async (tx) => {
        const co = await this.posting.lockCompany(tx, ctx);
        const live = await tx.selectFrom('fx_revaluations as r').innerJoin('vouchers as v', 'v.id', 'r.voucher_id').select('v.number')
          .where('r.company_id', '=', ctx.companyId!).where('r.date', '=', date).where('v.status', '=', 'active').executeTakeFirst();
        if (live) throw new AppError('ALREADY_REVALUED', `${niceDate(date)} is already revalued by ${live.number}. Cancel its reversal and then ${live.number} to run it again.`, 409, 'date');
        const all = await this.positions(tx, ctx, date);
        const missing = all.find((p) => !p.rate);
        if (missing) throw new AppError('RATE_MISSING', `Add a ${missing.currency} rate for ${niceDate(date)} or earlier.`, 400, 'date');
        const moved = all.filter((p) => !parseMoney(p.difference!).isZero());
        if (!moved.length) throw new AppError('NOTHING_TO_REVALUE', 'Foreign balances are already at the closing rate.', 409, 'date');
        const unrealised = await this.posting.exchangeLedger(tx, ctx, 'unrealised_exchange');
        const total = moved.reduce((s, p) => s.plus(parseMoney(p.difference!)), parseMoney('0'));
        const flip = (a: string, back: boolean) => (back ? toMoneyString(parseMoney(a).neg()) : a);
        const lines = (back: boolean) => [
          ...moved.map((p) => ({ ledgerId: p.id, signed: flip(p.difference!, back), narration: `${p.currency} at ${p.rate!.rate}` })),
          // Dropped by posting when gains and losses cancel out exactly.
          { ledgerId: unrealised, signed: flip(toMoneyString(total.neg()), back) },
        ];
        const journal = await tx.selectFrom('voucher_types').select('id').where('company_id', '=', ctx.companyId!).where('base_type', '=', 'journal').orderBy('name').executeTakeFirstOrThrow();
        const post = (on: string, back: boolean, reversalOfId?: string) => this.posting.postDraft(tx, ctx, co, {
          typeId: journal.id, date: on, mode: 'accounting', idempotencyKey: randomUUID(), revaluation: true, reversalOfId,
          narration: back ? `Reversal of exchange revaluation at ${niceDate(date)}` : `Exchange revaluation at ${niceDate(date)}`, lines: () => lines(back),
        });
        const voucher = await post(date, false), reversal = await post(next, true, voucher.id);
        await tx.insertInto('fx_revaluations').values({
          org_id: ctx.orgId, company_id: ctx.companyId!, date, voucher_id: voucher.id, reversal_id: reversal.id,
          rates: JSON.stringify(Object.fromEntries(all.map((p) => [p.currency, { rate: p.rate!.rate, date: p.rate!.date, source: p.rate!.source }]))),
        }).execute();
        return { voucher, reversal };
      });
    } catch (e) { return mapDbError(e); }
  }

  /** Every foreign ledger with a balance in either currency, at the latest rate on or before the date. Signed, Dr +. */
  private async positions(tx: Tx, ctx: RequestCtx, d: string) {
    const ledgers = await tx.selectFrom('ledgers').select(['id', 'name', 'currency']).where('company_id', '=', ctx.companyId!).where('currency', 'is not', null).orderBy('name').execute();
    if (!ledgers.length) return [];
    const bal = await ledgerBalances(tx, ctx.companyId!, { to: d });
    const { rows } = await sql<{ id: string; fx: string }>`
      select e.ledger_id as id, sum(e.fx_amount)::text as fx from voucher_entries e join vouchers v on v.id = e.voucher_id
      where e.company_id = ${ctx.companyId!} and v.status = 'active' and v.date <= ${d}::date and e.fx_amount is not null group by 1`.execute(tx);
    const fx = new Map(rows.map((r) => [r.id, r.fx])), rates = new Map<string, Awaited<ReturnType<FxController['latestRate']>>>();
    for (const c of new Set(ledgers.map((l) => l.currency!))) rates.set(c, await this.latestRate(tx, ctx, c, d));
    return ledgers.map((l) => {
      const f = fx.get(l.id) ?? '0.00', booked = toMoneyString(bal.get(l.id) ?? parseMoney('0')), rate = rates.get(l.currency!);
      const value = rate ? fxValue(f, rate.rate) : null;
      return { id: l.id, name: l.name, currency: l.currency!, fx: f, booked, rate, value, difference: value === null ? null : toMoneyString(parseMoney(value).minus(parseMoney(booked))) };
    }).filter((p) => !parseMoney(p.fx).isZero() || !parseMoney(p.booked).isZero());
  }
}
