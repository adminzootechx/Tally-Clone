import { Body, Controller, Get, Inject, Param, Put } from '@nestjs/common';
import { fromDrCr, MoneyError, parseMoney, splitDrCr, toMoneyString } from '@bahi/shared';
import { Kysely, sql, Transaction } from 'kysely';
import { recordEdit } from '../audit/edit-log';
import { Ctx, Requires, RequestCtx } from '../auth/current';
import { AppError } from '../common/app-error';
import { isoDate, UUID } from '../common/validate';
import { DB } from '../db/database';
import { withOrgTx } from '../db/tx';
import { PostingService } from '../vouchers/posting.service';

type Tx = Transaction<DB>;
interface Row { billName: string; billDate: string; dueDate: string | null; signed: string }

@Controller('companies/:companyId/ledgers/:id/opening-bills')
export class OpeningBillsController {
  constructor(@Inject(DB) private readonly db: Kysely<DB>, private readonly posting: PostingService) {}

  @Get() @Requires('masters.manage', 'report.view')
  get(@Ctx() ctx: RequestCtx, @Param('id') id: string) {
    return withOrgTx(this.db, ctx.orgId, async (tx) => this.view(tx, await this.ledger(tx, ctx, id)));
  }

  /** Replaces the ledger's whole list. */
  @Put() @Requires('masters.manage')
  put(@Ctx() ctx: RequestCtx, @Param('id') id: string, @Body() b: any) {
    const rows = parse(b);
    return withOrgTx(this.db, ctx.orgId, async (tx) => {
      const co = await this.posting.lockCompany(tx, ctx);
      const ledger = await this.ledger(tx, ctx, id);
      if (!ledger.billwise) throw new AppError('BILLS_NOT_ALLOWED', "This ledger isn't tracked bill by bill.", 400);
      if (ledger.currency) throw new AppError('FX_OPENING', 'Bring in foreign opening bills with a journal, so each has its amount and rate.', 400);
      if (co.lockedUntil) throw new AppError('PERIOD_LOCKED', "Opening bills can't change after a period is locked.", 400);
      rows.forEach((r, i) => {
        if (co.booksFrom && r.billDate > co.booksFrom) {
          throw new AppError('BAD_REQUEST', 'An opening bill is dated on or before the day the books begin. Enter later bills as invoices or vouchers.', 400, `bills[${i}].billDate`);
        }
      });
      const before = await this.view(tx, ledger);
      await sql`delete from opening_bills where ledger_id = ${ledger.id} and company_id = ${ctx.companyId!}`.execute(tx);
      for (const [i, r] of rows.entries()) {
        await sql`insert into opening_bills (org_id, company_id, ledger_id, line_no, bill_name, bill_date, due_date, amount)
          values (${ctx.orgId}, ${ctx.companyId!}, ${ledger.id}, ${i + 1}, ${r.billName}, ${r.billDate}, ${r.dueDate}, ${r.signed})`.execute(tx);
      }
      await this.posting.assertBillsCovered(tx, ctx.companyId!, [...before.bills, ...rows].map((r) => ({ party: ledger.id, billName: r.billName })));
      const after = await this.view(tx, ledger);
      await recordEdit(tx, ctx, { companyId: ctx.companyId!, entity: 'ledger', entityId: ledger.id, action: 'alter', before: { openingBills: before.bills }, after: { openingBills: after.bills } });
      return after;
    });
  }

  private async ledger(tx: Tx, ctx: RequestCtx, id: string) {
    const l = UUID.test(id) ? await tx.selectFrom('ledgers').select(['id', 'billwise', 'opening_amount', 'currency']).where('id', '=', id).where('company_id', '=', ctx.companyId!).executeTakeFirst() : undefined;
    if (!l) throw new AppError('NOT_FOUND', 'Not found.', 404);
    return l;
  }

  private async view(tx: Tx, l: { id: string; opening_amount: string }) {
    const { rows } = await sql<{ billName: string; billDate: string; dueDate: string | null; amount: string }>`
      select bill_name as "billName", to_char(bill_date, 'YYYY-MM-DD') as "billDate", to_char(due_date, 'YYYY-MM-DD') as "dueDate", amount::text as amount
      from opening_bills where ledger_id = ${l.id} order by line_no`.execute(tx);
    const inBills = rows.reduce((a, r) => a.plus(parseMoney(r.amount)), parseMoney('0.00'));
    return {
      opening: splitDrCr(l.opening_amount), notInBills: splitDrCr(toMoneyString(parseMoney(l.opening_amount).minus(inBills))),
      bills: rows.map(({ amount, ...r }) => ({ ...r, ...splitDrCr(amount) })),
    };
  }
}

function parse(b: any): Row[] {
  const bad = (m: string, f: string) => new AppError('BAD_REQUEST', m, 400, f);
  if (!Array.isArray(b?.bills) || b.bills.length > 2000) throw bad('Send a list of up to 2,000 bills.', 'bills');
  const seen = new Set<string>();
  return b.bills.map((x: any, i: number): Row => {
    const f = `bills[${i}]`;
    const billName = typeof x?.billName === 'string' ? x.billName.trim() : '';
    if (!billName || billName.length > 100) throw bad('Enter a bill number up to 100 characters.', `${f}.billName`);
    if (seen.has(billName.toLowerCase())) throw bad(`${billName} is listed twice.`, `${f}.billName`);
    seen.add(billName.toLowerCase());
    const billDate = isoDate(x.billDate, `${f}.billDate`);
    const dueDate = x.dueDate ? isoDate(x.dueDate, `${f}.dueDate`) : null;
    if (dueDate && dueDate < billDate) throw bad("The due date can't be before the bill date.", `${f}.dueDate`);
    try {
      if ([x.dr, x.cr].some((v) => typeof v === 'string' && v.startsWith('-'))) throw new MoneyError();
      const amount = fromDrCr(x.dr || undefined, x.cr || undefined);
      if (amount.isZero()) throw new MoneyError();
      return { billName, billDate, dueDate, signed: toMoneyString(amount) };
    } catch (e) {
      if (e instanceof MoneyError) throw new AppError('INVALID_AMOUNT', 'Enter one amount, debit or credit, above zero.', 400, `${f}.dr`);
      throw e;
    }
  });
}
