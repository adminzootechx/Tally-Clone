import { Body, Controller, Get, Inject, Param, Patch, Post, Query } from '@nestjs/common';
import { Frequency, nextDue, todayIST } from '@bahi/shared';
import { randomUUID } from 'crypto';
import { Kysely, sql, Transaction } from 'kysely';
import { recordEdit } from '../audit/edit-log';
import { Ctx, Requires, RequestCtx } from '../auth/current';
import { AppError } from '../common/app-error';
import { isoDate, str, UUID } from '../common/validate';
import { DB } from '../db/database';
import { withOrgTx } from '../db/tx';
import { parseInput } from './dto';
import { PostingService } from './posting.service';
import { mapDbError, niceDate } from './rules';

type Tx = Transaction<DB>;
const FREQ: Frequency[] = ['weekly', 'monthly', 'quarterly', 'yearly'];
const notFound = () => new AppError('NOT_FOUND', 'Not found.', 404);
const ymd = (c: string) => sql<string>`to_char(${sql.ref(c)}, 'YYYY-MM-DD')`;
const COLS = (tx: Tx) => tx.selectFrom('recurring_vouchers').select([
  'id', 'name', 'frequency', 'day', ymd('start_date').as('startDate'), ymd('end_date').as('endDate'), ymd('next_date').as('nextDate'),
  'body as voucher', 'active', 'last_voucher_id as lastVoucherId', 'version',
]);
type Row = Awaited<ReturnType<ReturnType<typeof COLS>['executeTakeFirstOrThrow']>>;

/** The template without a date: the date comes from the schedule. Shape-checked like a voucher. */
function template(v: any) {
  const { input, lines } = parseInput({ ...(v ?? {}), date: '2000-01-01' });
  const { date: _d, number: _n, ...rest } = input;
  return { ...rest, lines: lines.map(({ signed: _s, ...l }) => l) };
}

/** After `date`, the next due date within the end date, or null when the schedule is over. */
const after = (r: { frequency: Frequency; day: number; endDate: string | null }, date: string) => {
  const n = nextDue(date, r.frequency, r.day);
  return r.endDate && n > r.endDate ? null : n;
};

/** Recurring entries: rent, salaries, software, fees. Due ones are a reminder; a person posts them. */
@Controller('companies/:companyId/recurring')
export class RecurringController {
  constructor(@Inject(DB) private readonly db: Kysely<DB>, private readonly posting: PostingService) {}

  @Get() @Requires('voucher.create', 'report.view')
  async list(@Ctx() ctx: RequestCtx, @Query('dueBy') dueBy?: string) {
    const by = dueBy === undefined ? null : isoDate(dueBy, 'dueBy');
    const rows = await withOrgTx(this.db, ctx.orgId, (tx) => {
      let q = COLS(tx).where('company_id', '=', ctx.companyId!);
      if (by) q = q.where('active', '=', true).where('next_date', '<=', by);
      return q.orderBy('next_date').orderBy('name').execute();
    });
    // How many dates have come due by then: a reminder that three months of rent are waiting reads differently.
    return rows.map((r) => {
      let n = 0;
      for (let d: string | null = r.nextDate; by && d && d <= by && n < 400; d = after(r, d)) n++;
      return { ...r, ...(by ? { dueCount: n } : {}) };
    });
  }

  @Post() @Requires('voucher.create')
  create(@Ctx() ctx: RequestCtx, @Body() b: any) {
    const f = this.fields(b, true) as Required<ReturnType<RecurringController['fields']>>;
    return withOrgTx(this.db, ctx.orgId, async (tx) => {
      const { id } = await this.named(tx.insertInto('recurring_vouchers').values({
        org_id: ctx.orgId, company_id: ctx.companyId!, name: f.name, frequency: f.frequency, day: f.day, start_date: f.startDate,
        end_date: f.endDate ?? null, next_date: f.startDate, body: JSON.stringify(f.voucher), created_by_user_id: ctx.userId,
      }).returning('id').executeTakeFirstOrThrow(), f.name);
      const out = await COLS(tx).where('id', '=', id).executeTakeFirstOrThrow();
      await recordEdit(tx, ctx, { companyId: ctx.companyId!, entity: 'recurring_voucher', entityId: id, action: 'create', after: out });
      return out;
    });
  }

  @Patch(':id') @Requires('voucher.create')
  patch(@Ctx() ctx: RequestCtx, @Param('id') id: string, @Body() b: any) {
    const f = this.fields(b, false);
    if (b?.active !== undefined && typeof b.active !== 'boolean') throw new AppError('BAD_REQUEST', 'active must be true or false.', 400, 'active');
    return this.change(ctx, id, async (tx, r) => {
      const set: Record<string, unknown> = { version: sql`version + 1` };
      if (f.name !== undefined) set.name = f.name;
      if (f.voucher !== undefined) set.body = JSON.stringify(f.voucher);
      if (f.frequency !== undefined) set.frequency = f.frequency;
      if (f.day !== undefined) set.day = f.day;
      if (f.endDate !== undefined) set.end_date = f.endDate;
      if (b?.active !== undefined) set.active = b.active && r.nextDate !== null;
      await this.named(tx.updateTable('recurring_vouchers').set(set).where('id', '=', id).execute(), f.name ?? r.name);
    });
  }

  /** Moves past the next date without posting: the rent waived this month. */
  @Post(':id/skip') @Requires('voucher.create')
  skip(@Ctx() ctx: RequestCtx, @Param('id') id: string) {
    return this.change(ctx, id, async (tx, r) => {
      this.checkLive(r);
      const n = after(r, r.nextDate!);
      await tx.updateTable('recurring_vouchers').set({ next_date: n, active: n !== null, version: sql`version + 1` }).where('id', '=', id).execute();
    });
  }

  /** Posts the next due entry, dated on its due date, then moves the schedule on. */
  @Post(':id/post') @Requires('voucher.create')
  async post(@Ctx() ctx: RequestCtx, @Param('id') id: string) {
    let voucher: unknown;
    try {
      const recurring = await this.change(ctx, id, async (tx, r) => {
        this.checkLive(r);
        if (r.nextDate! > todayIST()) throw new AppError('NOT_DUE', `${r.name} is next due on ${niceDate(r.nextDate!)}.`, 409);
        voucher = (await this.posting.createIn(tx, ctx, { ...(r.voucher as object), date: r.nextDate }, randomUUID())).voucher;
        const n = after(r, r.nextDate!);
        await tx.updateTable('recurring_vouchers').set({ next_date: n, active: n !== null, last_voucher_id: (voucher as { id: string }).id, version: sql`version + 1` })
          .where('id', '=', id).execute();
      });
      return { recurring, voucher };
    } catch (e) { return mapDbError(e); }
  }

  private checkLive(r: Row) {
    if (r.nextDate === null) throw new AppError('RECURRING_ENDED', `${r.name} has ended.`, 409);
    if (!r.active) throw new AppError('RECURRING_PAUSED', `${r.name} is paused. Resume it first.`, 409);
  }

  /** Locks the row, applies `fn`, logs the change and returns the row as it now is. */
  private change(ctx: RequestCtx, id: string, fn: (tx: Tx, r: Row) => Promise<void>) {
    if (!UUID.test(id)) throw notFound();
    return withOrgTx(this.db, ctx.orgId, async (tx) => {
      const before = await COLS(tx).where('id', '=', id).where('company_id', '=', ctx.companyId!).forUpdate().executeTakeFirst();
      if (!before) throw notFound();
      await fn(tx, before);
      const out = await COLS(tx).where('id', '=', id).executeTakeFirstOrThrow();
      await recordEdit(tx, ctx, { companyId: ctx.companyId!, entity: 'recurring_voucher', entityId: id, action: 'alter', before, after: out });
      return out;
    });
  }

  private async named<T>(p: Promise<T>, name: string) {
    try { return await p; } catch (e: any) {
      if (e?.code === '23505' && String(e.constraint).includes('recurring_vouchers_name')) throw new AppError('DUPLICATE_NAME', `${name} already exists.`, 409, 'name');
      throw e;
    }
  }

  private fields(b: any, all: boolean) {
    const has = (k: string) => all || b?.[k] !== undefined;
    const out: { name?: string; frequency?: Frequency; day?: number; startDate?: string; endDate?: string | null; voucher?: unknown } = {};
    if (has('name')) out.name = str(b, 'name');
    if (has('frequency')) {
      if (!FREQ.includes(b?.frequency)) throw new AppError('BAD_REQUEST', 'Choose weekly, monthly, quarterly or yearly.', 400, 'frequency');
      out.frequency = b.frequency;
    }
    if (has('day')) {
      if (!Number.isInteger(b?.day) || b.day < 1 || b.day > 31) throw new AppError('BAD_REQUEST', 'Choose a day from 1 to 31.', 400, 'day');
      out.day = b.day;
    }
    if (all) out.startDate = isoDate(b?.startDate, 'startDate');
    if (b?.endDate !== undefined) out.endDate = b.endDate === null || b.endDate === '' ? null : isoDate(b.endDate, 'endDate');
    if (out.endDate && out.startDate && out.endDate < out.startDate) throw new AppError('BAD_REQUEST', 'End on or after the start date.', 400, 'endDate');
    if (has('voucher')) out.voucher = template(b?.voucher);
    return out;
  }
}
