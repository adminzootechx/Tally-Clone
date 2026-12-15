import { Inject, Injectable } from '@nestjs/common';
import { costSplitGaps, fxValue, fyOf, mirrorEntries, parseMoney, settleFx, splitDrCr, toMoneyString } from '@bahi/shared';
import { Kysely, sql, Transaction } from 'kysely';
import { recordEdit } from '../audit/edit-log';
import type { RequestCtx } from '../auth/current';
import { PERMISSIONS } from '../auth/permissions';
import { AppError } from '../common/app-error';
import { addDays, isoDate, UUID } from '../common/validate';
import { DB } from '../db/database';
import { withOrgTx } from '../db/tx';
import { BillIn, BillOut, CostOut, PaymentMode, LineOut, fxSigned, ParsedLine, parseInput, VoucherInput, VoucherOut } from './dto';
import { checkDate, checkTypeRule, inr, mapDbError, niceDate } from './rules';
import { nextNumber } from './numbering';

type Tx = Transaction<DB>;
export type Company = { booksFrom: string | null; lockedUntil: string | null; fyStartMonth: number; voucherCorrection: 'alter' | 'reverse_only' };
type Alloc = { kind: string; bill_name: string; bill_date: string; due_date: string | null; amount: string; fx_amount?: string | null };
/** A cost allocation as stored: same sign as its entry. */
type Cost = { centre_id: string; amount: string };

const notFound = () => new AppError('NOT_FOUND', 'Not found.', 404);
const ymd = (c: string) => sql<string>`to_char(${sql.ref(c)}, 'YYYY-MM-DD')`;

/** What a module hands over to be posted. Amounts are signed (Dr +, Cr -); bills follow the same rules as typed vouchers. */
export interface Draft {
  typeId: string; date: string; narration?: string; partyLedgerId?: string; gstRegistrationId?: string; placeOfSupply?: string;
  mode: 'accounting' | 'invoice'; idempotencyKey: string;
  /** Revaluation only: moves a foreign ledger's rupees without any foreign amount. */
  revaluation?: boolean; reversalOfId?: string;
  /** Called with the voucher number and year once known, so a bill can be named after them. */
  lines: (number: string, fy: string) => { ledgerId: string; signed: string; narration?: string; bills?: BillIn[] }[];
}

const VROW = (tx: Tx) => tx.selectFrom('vouchers').select([
  'id', 'voucher_type_id', 'number', 'fy', 'narration', 'party_ledger_id', 'status', 'source', 'version', 'mode',
  'created_by_user_id', 'reversal_of_id', ymd('date').as('date'),
]);
type VRow = Awaited<ReturnType<ReturnType<typeof VROW>['executeTakeFirstOrThrow']>>;

@Injectable()
export class PostingService {
  /** Higher modules register checks that run inside the cancel transaction, after the status changes. */
  /** `replacing` is true when a corrected document is about to be posted in the same transaction. */
  readonly onCancel: ((tx: Tx, ctx: RequestCtx, voucherId: string, replacing: boolean) => Promise<void>)[] = [];
  /** Higher modules may refuse a reversal of a voucher they own (it must be cancelled through them instead). */
  readonly onReverse: ((tx: Tx, voucherId: string) => Promise<void>)[] = [];

  constructor(@Inject(DB) private readonly db: Kysely<DB>) {}

  // ---------- for other modules ----------
  /** The only way another module writes to the ledger. Runs inside the caller's transaction; call lockCompany first. */
  async postDraft(tx: Tx, ctx: RequestCtx, co: Company, d: Draft) {
    const companyId = ctx.companyId!;
    checkDate(d.date, co);
    const fy = fyOf(d.date, co.fyStartMonth).label;
    const type = await tx.selectFrom('voucher_types').select(['id', 'name', 'prefix'])
      .where('id', '=', d.typeId).where('company_id', '=', companyId).executeTakeFirstOrThrow();
    const number = await nextNumber(tx, { orgId: ctx.orgId, companyId, voucherTypeId: type.id, fy, prefix: type.prefix });
    const lines: ParsedLine[] = d.lines(number, fy).filter((l) => !parseMoney(l.signed).isZero());
    if (!d.revaluation) await this.expandFx(tx, ctx, lines);
    const infos = await tx.selectFrom('ledgers').select(['id', 'billwise', 'default_credit_days'])
      .where('company_id', '=', companyId).where('id', 'in', lines.map((l) => l.ledgerId)).execute();
    const byId = new Map(infos.map((l) => [l.id, l]));
    const allocs: Alloc[][] = [], settled = new Map<string, ReturnType<typeof parseMoney>>();
    for (let i = 0; i < lines.length; i++) allocs.push(await this.bills(tx, companyId, d.date, lines[i], i, byId.get(lines[i].ledgerId)!, settled));
    const { id } = await tx.insertInto('vouchers').values({
      org_id: ctx.orgId, company_id: companyId, voucher_type_id: type.id, number, fy, date: d.date, narration: d.narration ?? null,
      party_ledger_id: d.partyLedgerId ?? null, gst_registration_id: d.gstRegistrationId ?? null, place_of_supply: d.placeOfSupply ?? null,
      mode: d.mode, source: 'ui', idempotency_key: d.idempotencyKey, created_by_user_id: ctx.userId, reversal_of_id: d.reversalOfId ?? null,
    }).returning('id').executeTakeFirstOrThrow();
    await this.insertLines(tx, ctx, id, d.date, allocs, lines);
    const voucher = await this.render(tx, ctx, await this.row(tx, ctx, id));
    await recordEdit(tx, ctx, { companyId, entity: 'voucher', entityId: id, action: 'create', after: voucher });
    return voucher;
  }

  /** Bank reconciliation: when the bank cleared these entries, or null. Not part of the books, so allowed in a locked period. */
  async setBankDate(tx: Tx, ctx: RequestCtx, entryIds: string[], date: string | null) {
    const r = await tx.updateTable('voucher_entries').set({ bank_date: date }).where('company_id', '=', ctx.companyId!).where('id', 'in', entryIds).executeTakeFirst();
    if (Number(r.numUpdatedRows) !== entryIds.length) throw notFound();
  }

  /** A voucher the bank statement is matched to would leave the reconciliation wrong if it changed. */
  private async checkNotReconciled(tx: Tx, voucherId: string) {
    const r = await tx.selectFrom('voucher_entries').select('id').where('voucher_id', '=', voucherId).where('bank_date', 'is not', null).limit(1).executeTakeFirst();
    if (r) throw new AppError('VOUCHER_RECONCILED', 'This voucher is reconciled with the bank. Undo the bank match or bank date first.', 409);
  }

  /** Pending amount of a bill: Dr positive. */
  async billPending(tx: Tx, companyId: string, partyLedgerId: string, billName: string, excludeId?: string) {
    const { rows } = await sql<{ open: string }>`select coalesce(sum(amount), 0)::text as open from bill_rows
      where company_id = ${companyId} and party_ledger_id = ${partyLedgerId} and bill_name = ${billName}
        ${excludeId ? sql`and voucher_id is distinct from ${excludeId}::uuid` : sql``}`.execute(tx);
    return parseMoney(rows[0].open);
  }

  /**
   * After a change, refuses to leave a settlement with nothing to settle: where a bill has settlements, what raised it
   * (a new bill, an advance or an opening bill) must still be there and be at least as large.
   */
  async assertBillsCovered(tx: Tx, companyId: string, refs: { party: string; billName: string }[]) {
    for (const r of new Map(refs.map((x) => [`${x.party}|${x.billName}`, x])).values()) {
      const { rows: [x] } = await sql<{ settled: string; origin: string; net: string }>`
        select coalesce(sum(amount) filter (where kind = 'agst_ref'), 0)::text as settled,
          coalesce(sum(amount) filter (where kind in ('new_ref', 'advance')), 0)::text as origin,
          coalesce(sum(amount) filter (where kind <> 'on_account'), 0)::text as net
        from bill_rows where company_id = ${companyId} and party_ledger_id = ${r.party} and bill_name = ${r.billName}`.execute(tx);
      // Net, not a count: a reversed settlement and its reversal cancel out.
      if (parseMoney(x.settled).isZero()) continue;
      const origin = parseMoney(x.origin), net = parseMoney(x.net);
      // What is left must be on the origin's side and no bigger than it: settlements only ever reduce a bill.
      if (origin.isZero() || (!net.isZero() && net.isNegative() !== origin.isNegative()) || net.abs().gt(origin.abs())) {
        throw new AppError('HAS_DEPENDENTS', `Bill ${r.billName} has been settled for more than it would then be. Change or cancel the settlement first.`, 409);
      }
    }
  }

  /** The bills a voucher raises or settles. */
  private async billRefs(tx: Tx, voucherId: string) {
    return tx.selectFrom('bill_allocations as b').innerJoin('voucher_entries as e', 'e.id', 'b.entry_id')
      .select(['b.party_ledger_id as party', 'b.bill_name as billName']).where('e.voucher_id', '=', voucherId).where('b.kind', '<>', 'on_account').execute();
  }

  // ---------- create ----------
  async create(ctx: RequestCtx, body: unknown, key: string | undefined) {
    if (!key || !UUID.test(key)) throw new AppError('IDEMPOTENCY_KEY_REQUIRED', 'Missing Idempotency-Key header.', 400);
    const companyId = ctx.companyId!;
    const find = (tx: Tx) => tx.selectFrom('vouchers').select('id')
      .where('company_id', '=', companyId).where('idempotency_key', '=', key).executeTakeFirst();
    try {
      return await withOrgTx(this.db, ctx.orgId, (tx) => this.createIn(tx, ctx, body, key));
    } catch (e: any) {
      if (e?.code === '23505' && String(e.constraint).includes('idempotency_key')) {
        return withOrgTx(this.db, ctx.orgId, async (tx) => {
          const seen = await find(tx);
          if (!seen) throw e;
          return { created: false, voucher: await this.render(tx, ctx, await this.row(tx, ctx, seen.id)) };
        });
      }
      return mapDbError(e);
    }
  }

  /** Same posting path for direct entry and an approved draft (direct = false); caller owns the transaction. */
  async createIn(tx: Tx, ctx: RequestCtx, body: unknown, key: string, direct = true) {
    if (!UUID.test(key)) throw new AppError('IDEMPOTENCY_KEY_REQUIRED', 'Missing Idempotency-Key header.', 400);
    const { input, lines } = parseInput(body);
    const companyId = ctx.companyId!;
    const co = await this.lockCompany(tx, ctx);
    const seen = await tx.selectFrom('vouchers').select('id').where('company_id', '=', companyId).where('idempotency_key', '=', key).executeTakeFirst();
    if (seen) return { created: false, voucher: await this.render(tx, ctx, await this.row(tx, ctx, seen.id)) };
    if (direct) await this.checkPostLimit(tx, ctx, lines);
    await this.expandFx(tx, ctx, lines);
    const p = await this.prepare(tx, ctx, input, lines, co);
    const number = p.type.numbering === 'auto'
      ? await nextNumber(tx, { orgId: ctx.orgId, companyId, voucherTypeId: p.type.id, fy: p.fy, prefix: p.type.prefix })
      : this.manualNumber(input);
    const { id } = await this.guardNumber(p.type.name, p.fy, number, () => tx.insertInto('vouchers').values({
      org_id: ctx.orgId, company_id: companyId, voucher_type_id: p.type.id, number, fy: p.fy, date: input.date,
      narration: input.narration ?? null, party_ledger_id: input.partyLedgerId ?? null,
      mode: 'accounting', source: 'ui', idempotency_key: key, created_by_user_id: ctx.userId,
    }).returning('id').executeTakeFirstOrThrow());
    await this.insertLines(tx, ctx, id, input.date, p.allocs, lines, p.costs);
    const voucher = await this.render(tx, ctx, await this.row(tx, ctx, id));
    await recordEdit(tx, ctx, { companyId, entity: 'voucher', entityId: id, action: 'create', after: voucher });
    return { created: true, voucher };
  }

  // ---------- alter ----------
  async alter(ctx: RequestCtx, id: string, body: unknown, ifMatch: string | undefined) {
    if (!UUID.test(id)) throw notFound();
    const perms = PERMISSIONS[ctx.role!] as string[];
    const version = Number(/^(?:W\/)?"?(\d+)"?$/.exec((ifMatch ?? '').trim())?.[1]);
    if (!ifMatch || !Number.isInteger(version)) throw new AppError('IF_MATCH_REQUIRED', 'Missing If-Match header.', 400);
    const { input, lines } = parseInput(body);
    const companyId = ctx.companyId!;
    try {
      return await withOrgTx(this.db, ctx.orgId, async (tx) => {
        const co = await this.lockCompany(tx, ctx);
        const old = await VROW(tx).where('id', '=', id).where('company_id', '=', companyId).forUpdate().executeTakeFirst();
        if (!old) throw notFound();
        if (!perms.includes('voucher.alter_any') && old.created_by_user_id !== ctx.userId) throw this.forbidden();
        this.checkCorrectable(co);
        this.checkEditable(old);
        await this.checkNotReversed(tx, old);
        await this.checkNotReconciled(tx, id);
        const approved = await tx.selectFrom('document_drafts').select('id')
          .where('company_id', '=', companyId).where('voucher_id', '=', id).where('status', '=', 'posted').executeTakeFirst();
        if (approved) throw new AppError('APPROVED_VOUCHER_READONLY', 'Cancel this approved voucher and submit a new draft for approval.', 409);
        if (old.mode === 'invoice') throw new AppError('INVOICE_READONLY', 'Cancel this invoice and enter it again.', 409);
        if (old.version !== version) this.conflict();
        if (input.voucherTypeId !== old.voucher_type_id) {
          throw new AppError('VOUCHER_TYPE_CHANGE', "A voucher's type can't be changed.", 400, 'voucherTypeId');
        }
        checkDate(old.date, co, false);
        await this.checkPostLimit(tx, ctx, lines);
        if (await tx.selectFrom('voucher_entries').select('id').where('voucher_id', '=', id).where('fx_currency', 'is not', null).limit(1).executeTakeFirst()) {
          throw new AppError('FX_VOUCHER_READONLY', "Foreign amounts and rates can't be changed once posted. Reverse or cancel this voucher and enter it again.", 409);
        }
        await this.expandFx(tx, ctx, lines, id);
        const p = await this.prepare(tx, ctx, input, lines, co, id);
        if (p.type.numbering === 'auto' && p.fy !== old.fy) {
          throw new AppError('FY_CHANGE', 'Move this voucher within its financial year, or cancel it and enter a new one.', 400, 'date');
        }
        const before = await this.render(tx, ctx, old);
        const number = p.type.numbering === 'auto' ? old.number : (input.number ?? old.number);
        await this.guardNumber(p.type.name, p.fy, number, () => tx.updateTable('vouchers').set({
          number, fy: p.fy, date: input.date, narration: input.narration ?? null, party_ledger_id: input.partyLedgerId ?? null,
          version: sql`version + 1`, updated_at: sql`now()`,
        }).where('id', '=', id).execute());
        const had = await this.billRefs(tx, id);
        // Entries are never re-parented (DB trigger): replace them. Bill allocations cascade.
        await tx.deleteFrom('voucher_entries').where('voucher_id', '=', id).execute();
        await this.insertLines(tx, ctx, id, input.date, p.allocs, lines, p.costs);
        await this.assertBillsCovered(tx, companyId, had);
        const after = await this.render(tx, ctx, await this.row(tx, ctx, id));
        await recordEdit(tx, ctx, { companyId, entity: 'voucher', entityId: id, action: 'alter', before, after });
        return after;
      });
    } catch (e) {
      return mapDbError(e);
    }
  }

  // ---------- cancel ----------
  cancel(ctx: RequestCtx, id: string) {
    if (!UUID.test(id)) throw notFound();
    return withOrgTx(this.db, ctx.orgId, async (tx) => this.cancelIn(tx, ctx, await this.lockCompany(tx, ctx), id));
  }

  /** Cancels inside the caller's transaction; call lockCompany first. */
  async cancelIn(tx: Tx, ctx: RequestCtx, co: Company, id: string, replacing = false) {
    const old = await VROW(tx).where('id', '=', id).where('company_id', '=', ctx.companyId!).forUpdate().executeTakeFirst();
    if (!old) throw notFound();
    this.checkCorrectable(co);
    this.checkEditable(old);
    await this.checkNotReversed(tx, old);
    await this.checkNotReconciled(tx, id);
    checkDate(old.date, co, false);
    const before = await this.render(tx, ctx, old);
    await tx.updateTable('vouchers').set({ status: 'cancelled', version: sql`version + 1`, updated_at: sql`now()` })
      .where('id', '=', id).execute();
    // These checks name what depends on the voucher; the bill check after them catches anything else, such as an adjusted advance.
    for (const check of this.onCancel) await check(tx, ctx, id, replacing);
    await this.assertBillsCovered(tx, ctx.companyId!, await this.billRefs(tx, id));
    const after = await this.render(tx, ctx, await this.row(tx, ctx, id));
    await recordEdit(tx, ctx, { companyId: ctx.companyId!, entity: 'voucher', entityId: id, action: 'cancel', before, after });
    return after;
  }

  // ---------- reverse ----------
  /**
   * Corrects a posted voucher without touching it: posts a voucher of the same type, dated in an open period, with every
   * entry and bill allocation flipped. Works when the original's period is locked, and under either correction policy.
   */
  async reverse(ctx: RequestCtx, id: string, body: any, key: string | undefined) {
    if (!key || !UUID.test(key)) throw new AppError('IDEMPOTENCY_KEY_REQUIRED', 'Missing Idempotency-Key header.', 400);
    if (!UUID.test(id)) throw notFound();
    const date = isoDate(body?.date, 'date');
    const narration = body?.narration == null || body.narration === '' ? undefined : String(body.narration);
    if (narration && narration.length > 1000) throw new AppError('BAD_REQUEST', 'narration must be text up to 1000 characters.', 400, 'narration');
    const number = typeof body?.number === 'string' && body.number.trim() ? body.number.trim().slice(0, 50) : undefined;
    const companyId = ctx.companyId!;
    try {
      return await withOrgTx(this.db, ctx.orgId, async (tx) => {
        const co = await this.lockCompany(tx, ctx);
        const seen = await tx.selectFrom('vouchers').select('id').where('company_id', '=', companyId).where('idempotency_key', '=', key).executeTakeFirst();
        if (seen) return { created: false, voucher: await this.render(tx, ctx, await this.row(tx, ctx, seen.id)) };
        const old = await VROW(tx).where('id', '=', id).where('company_id', '=', companyId).forUpdate().executeTakeFirst();
        if (!old) throw notFound();
        if (old.status === 'cancelled') throw new AppError('VOUCHER_CANCELLED', "This voucher is cancelled and can't be changed.", 409);
        if (old.mode === 'invoice') throw new AppError('INVOICE_USE_NOTE', 'Correct an invoice with a credit note or debit note.', 409);
        for (const check of this.onReverse) await check(tx, old.id);
        if (old.reversal_of_id) throw new AppError('REVERSAL_OF_REVERSAL', 'This voucher is itself a reversal. Enter a fresh voucher instead.', 409);
        const done = await this.liveReversal(tx, old.id);
        if (done) throw new AppError('ALREADY_REVERSED', `${old.number} is already reversed by ${done.number}.`, 409);
        if (date < old.date) throw new AppError('REVERSAL_BEFORE_ORIGINAL', `Date a reversal on or after ${niceDate(old.date)}.`, 400, 'date');
        checkDate(date, co);
        const type = await tx.selectFrom('voucher_types').select(['id', 'name', 'prefix', 'numbering'])
          .where('id', '=', old.voucher_type_id).where('company_id', '=', companyId).executeTakeFirstOrThrow();
        const fy = fyOf(date, co.fyStartMonth).label;
        const num = type.numbering === 'auto'
          ? await nextNumber(tx, { orgId: ctx.orgId, companyId, voucherTypeId: type.id, fy, prefix: type.prefix })
          : this.manualNumber({ number } as VoucherInput);
        const src = await tx.selectFrom('voucher_entries').select(['id', 'ledger_id as ledgerId', 'amount', 'line_narration as narration', 'payment_mode',
          'fx_currency', 'fx_amount', 'fx_rate', ymd('fx_rate_date').as('fx_rate_date'), 'fx_rate_source'])
          .where('voucher_id', '=', old.id).orderBy('line_no').execute();
        const allocs = await tx.selectFrom('bill_allocations')
          .select(['entry_id', 'kind', 'bill_name', 'amount', 'fx_amount', ymd('bill_date').as('bill_date'), ymd('due_date').as('due_date')])
          .where('entry_id', 'in', src.map((e) => e.id)).execute();
        const costs = await tx.selectFrom('cost_allocations').select(['entry_id', 'centre_id', 'amount'])
          .where('entry_id', 'in', src.map((e) => e.id)).orderBy('seq').execute();
        const mirrored = mirrorEntries(src.map((e) => ({
          ...e, bills: allocs.filter((a) => a.entry_id === e.id), costs: costs.filter((x) => x.entry_id === e.id),
        })));
        const { id: newId } = await this.guardNumber(type.name, fy, num, () => tx.insertInto('vouchers').values({
          org_id: ctx.orgId, company_id: companyId, voucher_type_id: type.id, number: num, fy, date,
          narration: narration ?? `Reversal of ${old.number} dated ${niceDate(old.date)}`, party_ledger_id: old.party_ledger_id,
          mode: 'accounting', source: 'ui', idempotency_key: key, created_by_user_id: ctx.userId, reversal_of_id: old.id,
        }).returning('id').executeTakeFirstOrThrow());
        // Bills keep their names, dates and kinds so each one nets to zero against the original.
        await this.insertLines(tx, ctx, newId, date,
          mirrored.map((e) => e.bills.map((b) => ({ kind: b.kind, bill_name: b.bill_name, bill_date: b.bill_date, due_date: b.due_date, amount: b.amount, fx_amount: b.fx_amount }))),
          mirrored.map((e) => ({ ledgerId: e.ledgerId, signed: e.amount, narration: e.narration ?? undefined, paymentMode: (e.payment_mode ?? undefined) as PaymentMode | undefined,
            ...(e.fx_currency ? { fx: { currency: e.fx_currency, ...splitDrCr(e.fx_amount!), rate: e.fx_rate!, rateDate: e.fx_rate_date, rateSource: e.fx_rate_source! } } : {}) })),
          mirrored.map((e) => (e.costs ?? []).map((x) => ({ centre_id: x.centre_id, amount: x.amount }))));
        await this.assertBillsCovered(tx, companyId, await this.billRefs(tx, newId));
        const voucher = await this.render(tx, ctx, await this.row(tx, ctx, newId));
        await recordEdit(tx, ctx, { companyId, entity: 'voucher', entityId: newId, action: 'create', after: voucher });
        return { created: true, voucher };
      });
    } catch (e: any) {
      if (e?.code === '23505' && String(e.constraint).includes('idempotency_key')) {
        return withOrgTx(this.db, ctx.orgId, async (tx) => {
          const seen = await tx.selectFrom('vouchers').select('id').where('company_id', '=', companyId).where('idempotency_key', '=', key).executeTakeFirstOrThrow();
          return { created: false, voucher: await this.render(tx, ctx, await this.row(tx, ctx, seen.id)) };
        });
      }
      if (e?.code === '23505' && String(e.constraint).includes('one_live_reversal')) {
        throw new AppError('ALREADY_REVERSED', 'This voucher is already reversed.', 409);
      }
      return mapDbError(e);
    }
  }

  private liveReversal(tx: Tx, id: string) {
    return tx.selectFrom('vouchers').select(['id', 'number']).where('reversal_of_id', '=', id).where('status', '=', 'active').executeTakeFirst();
  }

  /** A reversed voucher stays as posted; undo the reversal first. */
  private async checkNotReversed(tx: Tx, v: VRow) {
    const r = await this.liveReversal(tx, v.id);
    if (r) throw new AppError('VOUCHER_REVERSED', `${v.number} is reversed by ${r.number}. Cancel ${r.number} first.`, 409);
  }

  /** The debit side of a voucher: what limits are measured against. */
  static total(lines: { signed: string }[]) {
    return lines.reduce((s, l) => { const a = parseMoney(l.signed); return a.isNegative() ? s : s.plus(a); }, parseMoney('0'));
  }

  /** A person's limits in this company; owners have none. */
  async limits(tx: Tx, ctx: RequestCtx) {
    const m = await tx.selectFrom('memberships').select(['post_limit', 'approve_limit'])
      .where('company_id', '=', ctx.companyId!).where('user_id', '=', ctx.userId).executeTakeFirst();
    return ctx.role === 'owner' || !m ? { post: null, approve: null } : { post: m.post_limit, approve: m.approve_limit };
  }

  private async checkPostLimit(tx: Tx, ctx: RequestCtx, lines: { signed: string }[]) {
    const { post } = await this.limits(tx, ctx), total = PostingService.total(lines);
    if (post != null && total.gt(parseMoney(post))) {
      throw new AppError('OVER_POST_LIMIT', `You can post up to ${inr(post)}. Save this ${inr(toMoneyString(total))} voucher for approval.`, 403);
    }
  }

  private checkCorrectable(co: Company) {
    if (co.voucherCorrection === 'reverse_only') {
      throw new AppError('CORRECT_BY_REVERSAL', 'This company corrects posted entries by reversal, or by a credit or debit note.', 409);
    }
  }

  // ---------- read ----------
  get(ctx: RequestCtx, id: string) {
    if (!UUID.test(id)) throw notFound();
    return withOrgTx(this.db, ctx.orgId, async (tx) => this.render(tx, ctx, await this.row(tx, ctx, id)));
  }

  async list(ctx: RequestCtx, q: Record<string, string | undefined>) {
    const limit = Math.min(Math.max(parseInt(q.limit ?? '50', 10) || 50, 1), 200);
    const sort = q.sort ?? '-created_at';
    if (!['-created_at', 'created_at', 'date', '-date'].includes(sort)) throw new AppError('BAD_REQUEST', 'Unknown sort.', 400, 'sort');
    const col = sort.replace('-', '') === 'date' ? 'date' : 'created_at';
    const desc = sort.startsWith('-');
    const from = q.from ? isoDate(q.from, 'from') : null, to = q.to ? isoDate(q.to, 'to') : null;
    if (q.typeId && !UUID.test(q.typeId)) throw new AppError('BAD_REQUEST', 'Unknown voucher type.', 400, 'typeId');
    let cur: [string, string] | null = null;
    if (q.cursor) {
      try {
        const c = JSON.parse(Buffer.from(q.cursor, 'base64url').toString());
        if (typeof c[0] !== 'string' || !UUID.test(c[1])) throw 0;
        cur = [c[0], c[1]];
      } catch { throw new AppError('BAD_CURSOR', 'Invalid cursor.', 400, 'cursor'); }
    }
    const key = sql.raw(`v.${col}`), dir = sql.raw(desc ? 'desc' : 'asc');
    const cast = sql.raw(col === 'date' ? 'date' : 'timestamptz');
    const rows = await withOrgTx(this.db, ctx.orgId, async (tx) => (await sql<any>`
      select v.id, to_char(v.date, 'YYYY-MM-DD') as date, t.name as "typeName", t.base_type as "baseType", v.number, v.status,
        coalesce(pl.name, (select l.name from voucher_entries e join ledgers l on l.id = e.ledger_id
                           where e.voucher_id = v.id and e.amount > 0 order by e.line_no limit 1)) as party,
        case when v.source = 'api' then 'API' else u.name end as "enteredBy",
        (select coalesce(sum(e.amount), 0) from voucher_entries e where e.voucher_id = v.id and e.amount > 0) as amount,
        ${key}::text as sortkey
      from vouchers v
      join voucher_types t on t.id = v.voucher_type_id
      left join ledgers pl on pl.id = v.party_ledger_id
      left join users u on u.id = v.created_by_user_id
      where v.company_id = ${ctx.companyId!}
        ${from ? sql`and v.date >= ${from}::date` : sql``}
        ${to ? sql`and v.date <= ${to}::date` : sql``}
        ${q.typeId ? sql`and v.voucher_type_id = ${q.typeId}::uuid` : sql``}
        ${cur ? sql`and (${key}, v.id) ${sql.raw(desc ? '<' : '>')} (${cur[0]}::${cast}, ${cur[1]}::uuid)` : sql``}
      order by ${key} ${dir}, v.id ${dir}
      limit ${limit + 1}`.execute(tx)).rows);
    const page = rows.slice(0, limit);
    const last = page[page.length - 1];
    const nextCursor = rows.length > limit ? Buffer.from(JSON.stringify([last.sortkey, last.id])).toString('base64url') : null;
    return { data: page.map(({ sortkey, ...r }: any) => r), meta: { nextCursor } };
  }

  // ---------- internals ----------
  private forbidden = () => new AppError('FORBIDDEN', "You don't have access to do this.", 403);
  private conflict(): never {
    throw new AppError('VERSION_CONFLICT', 'Someone else changed this voucher. Reload to see their version.', 409);
  }
  private checkEditable(v: VRow) {
    if (v.status === 'cancelled') throw new AppError('VOUCHER_CANCELLED', "This voucher is cancelled and can't be changed.", 409);
    if (v.source === 'api') throw new AppError('API_VOUCHER_READONLY', 'Correct this in the app that posted it, or post a journal.', 409);
  }
  private manualNumber(input: VoucherInput): string {
    if (!input.number) throw new AppError('NUMBER_REQUIRED', 'Enter a voucher number.', 400, 'number');
    return input.number;
  }
  private async guardNumber<T>(typeName: string, fy: string, number: string, fn: () => Promise<T>): Promise<T> {
    try { return await fn(); } catch (e: any) {
      if (e?.code === '23505' && String(e.constraint).includes('fy_number')) {
        throw new AppError('NUMBER_TAKEN', `${number} is already used in ${typeName} for FY ${fy}.`, 400, 'number');
      }
      throw e;
    }
  }

  /** Locks the company row (serialises posting) and returns its date rules. */
  async lockCompany(tx: Tx, ctx: RequestCtx): Promise<Company> {
    const c = await tx.selectFrom('companies')
      .select([ymd('books_from').as('booksFrom'), ymd('locked_until').as('lockedUntil'), 'fy_start_month as fyStartMonth', 'voucher_correction as voucherCorrection'])
      .where('id', '=', ctx.companyId!).forNoKeyUpdate().executeTakeFirstOrThrow();
    return c;
  }

  private async row(tx: Tx, ctx: RequestCtx, id: string) {
    const r = await VROW(tx).where('id', '=', id).where('company_id', '=', ctx.companyId!).executeTakeFirst();
    if (!r) throw notFound();
    return r;
  }

  /**
   * Foreign-currency lines, in place. Checks each line against its ledger's currency, turns bill amounts into rupees, and
   * relieves settled bills at the rate they are carried at. What is left over is the realised exchange difference, added
   * to `lines` as one more line. Call after lockCompany, before bills are checked.
   */
  private async expandFx(tx: Tx, ctx: RequestCtx, lines: ParsedLine[], excludeId?: string) {
    const companyId = ctx.companyId!;
    const infos = await tx.selectFrom('ledgers').select(['id', 'name', 'currency', 'billwise']).where('company_id', '=', companyId)
      .where('id', 'in', lines.map((l) => l.ledgerId)).execute();
    const byId = new Map(infos.map((l) => [l.id, l]));
    const left = new Map<string, { fx: ReturnType<typeof parseMoney>; base: ReturnType<typeof parseMoney> }>();
    let realised = parseMoney('0');
    for (const [i, l] of lines.entries()) {
      const led = byId.get(l.ledgerId), f = `lines[${i}]`;
      if (!led) continue; // reported by the ledger checks that follow
      if (!l.fx) {
        if (led.currency) throw new AppError('FX_REQUIRED', `${led.name} is kept in ${led.currency}. Enter the ${led.currency} amount and rate.`, 400, `${f}.fx`);
        continue;
      }
      if (!led.currency) throw new AppError('FX_NOT_ALLOWED', `${led.name} is kept in rupees.`, 400, `${f}.fx`);
      if (led.currency !== l.fx.currency) throw new AppError('BAD_REQUEST', `${led.name} is kept in ${led.currency}.`, 400, `${f}.fx.currency`);
      const bills = l.bills ?? [];
      if (!led.billwise || !bills.length) continue;
      const { currency, rate } = l.fx, neg = parseMoney(l.signed).isNegative(), value = parseMoney(l.signed).abs();
      const sum = bills.reduce((s, b) => s.plus(parseMoney(b.amount)), parseMoney('0')), whole = parseMoney(fxSigned(l.fx)).abs();
      if (!sum.eq(whole)) {
        throw new AppError('BILL_ALLOC_MISMATCH', `Bill amounts add up to ${currency} ${toMoneyString(sum)}, but the line is ${currency} ${toMoneyString(whole)}.`, 400, `${f}.bills`);
      }
      const base: ReturnType<typeof parseMoney>[] = [];
      let valued = parseMoney('0');
      for (const [m, b] of bills.entries()) {
        valued = valued.plus(parseMoney(fxValue(b.amount, rate)));
        if (b.kind !== 'agst_ref' || !b.billName) { base.push(parseMoney(fxValue(b.amount, rate))); continue; }
        const k = `${l.ledgerId}|${b.billName}`;
        let p = left.get(k);
        if (!p) {
          const { rows: [r] } = await sql<{ fx: string; base: string }>`select coalesce(sum(fx_amount), 0)::text as fx, coalesce(sum(amount), 0)::text as base from bill_rows
            where company_id = ${companyId} and party_ledger_id = ${l.ledgerId} and bill_name = ${b.billName} and kind <> 'on_account'
              ${excludeId ? sql`and voucher_id is distinct from ${excludeId}::uuid` : sql``}`.execute(tx);
          p = { fx: parseMoney(r.fx), base: parseMoney(r.base) };
        }
        // A bill is settled from the other side.
        if (p.fx.isZero() || p.fx.isNegative() === neg) throw new AppError('BILL_NOT_FOUND', `No open bill ${b.billName} for this party.`, 400, `${f}.bills[${m}].billName`);
        if (parseMoney(b.amount).gt(p.fx.abs())) {
          throw new AppError('BILL_OVER_SETTLED', `Bill ${b.billName} has only ${currency} ${toMoneyString(p.fx.abs())} pending.`, 400, `${f}.bills[${m}].amount`);
        }
        const s = settleFx({ fx: toMoneyString(p.fx.abs()), base: toMoneyString(p.base.abs()) }, b.amount, rate);
        base.push(parseMoney(s.carried));
        const sign = neg ? -1 : 1;
        left.set(k, { fx: p.fx.plus(parseMoney(b.amount).times(sign)), base: p.base.plus(parseMoney(s.carried).times(sign)) });
      }
      // Paise lost by rounding bill by bill belong to a bill raised here, if there is one.
      const raised = bills.map((b) => b.kind !== 'agst_ref').lastIndexOf(true);
      if (raised >= 0) base[raised] = base[raised].plus(value.minus(valued));
      if (base.some((b) => b.lte(0))) throw new AppError('INVALID_AMOUNT', 'This amount comes to less than one paisa.', 400, `${f}.bills`);
      const posted = base.reduce((s, b) => s.plus(b), parseMoney('0')), diff = value.minus(posted);
      l.bills = bills.map((b, m) => ({ ...b, fxAmount: b.amount, amount: toMoneyString(base[m]) }));
      l.signed = toMoneyString(neg ? posted.neg() : posted);
      realised = realised.plus(neg ? diff.neg() : diff);
    }
    if (!realised.isZero()) {
      lines.push({ ledgerId: await this.exchangeLedger(tx, ctx, 'exchange'), signed: toMoneyString(realised), narration: 'Realised exchange difference' });
    }
  }

  /** The ledger for exchange differences, made the first time one is needed. */
  async exchangeLedger(tx: Tx, ctx: RequestCtx, role: 'exchange' | 'unrealised_exchange'): Promise<string> {
    const companyId = ctx.companyId!, name = role === 'exchange' ? 'Exchange Gain or Loss' : 'Unrealised Exchange Difference';
    const had = await tx.selectFrom('ledgers').select('id').where('company_id', '=', companyId).where('role', '=', role).executeTakeFirst();
    if (had) return had.id;
    if (await tx.selectFrom('ledgers').select('id').where('company_id', '=', companyId).where(sql`lower(name)`, '=', name.toLowerCase()).executeTakeFirst()) {
      throw new AppError('DUPLICATE_NAME', `Rename your ledger called ${name}: FileIt needs that name for exchange differences.`, 409);
    }
    const g = await tx.selectFrom('groups').select('id').where('company_id', '=', companyId).where('is_system', '=', true).where('nature', '=', 'expense')
      .where('parent_id', 'is', null).where('affects_gross_profit', '=', false).executeTakeFirstOrThrow();
    const after = await tx.insertInto('ledgers').values({ org_id: ctx.orgId, company_id: companyId, group_id: g.id, name, role }).returning(['id', 'name', 'role']).executeTakeFirstOrThrow();
    await recordEdit(tx, ctx, { companyId, entity: 'ledger', entityId: after.id, action: 'create', after });
    return after.id;
  }

  /** All validation shared by create and alter; returns bill allocations per line. */
  private async prepare(tx: Tx, ctx: RequestCtx, input: VoucherInput, lines: ParsedLine[], co: Company, excludeId?: string) {
    const companyId = ctx.companyId!;
    checkDate(input.date, co);
    const type = await tx.selectFrom('voucher_types').select(['id', 'base_type', 'name', 'prefix', 'numbering'])
      .where('id', '=', input.voucherTypeId).where('company_id', '=', companyId).executeTakeFirst();
    if (!type) throw new AppError('VOUCHER_TYPE_NOT_FOUND', 'Voucher type not found.', 404, 'voucherTypeId');

    const ids = [...new Set([...lines.map((l) => l.ledgerId), ...(input.partyLedgerId ? [input.partyLedgerId] : [])])];
    const found = await tx.selectFrom('ledgers as l').innerJoin('groups as g', 'g.id', 'l.group_id')
      .select(['l.id', 'l.name', 'l.billwise', 'l.default_credit_days', 'l.cost_centre_applicable', 'g.behaves_as'])
      .where('l.company_id', '=', companyId).where('l.active', '=', true).where('l.id', 'in', ids).execute();
    const byId = new Map(found.map((l) => [l.id, l]));
    lines.forEach((l, i) => {
      if (!byId.has(l.ledgerId)) throw new AppError('LEDGER_NOT_FOUND', 'Ledger not found.', 404, `lines[${i}].ledgerId`);
    });
    if (input.partyLedgerId && !byId.has(input.partyLedgerId)) {
      throw new AppError('LEDGER_NOT_FOUND', 'Ledger not found.', 404, 'partyLedgerId');
    }
    checkTypeRule(type.base_type, lines.map((l) => byId.get(l.ledgerId)!.behaves_as));
    lines.forEach((l, i) => {
      if (!l.paymentMode) return;
      const kind = byId.get(l.ledgerId)!.behaves_as;
      if (kind !== 'bank' && kind !== 'cash') {
        throw new AppError('PAYMENT_MODE_NOT_ALLOWED', 'A payment mode goes on the cash or bank line.', 400, `lines[${i}].paymentMode`);
      }
      if ((l.paymentMode === 'cheque' || l.paymentMode === 'dd') && !l.instrumentNo?.trim()) {
        throw new AppError('CHEQUE_NUMBER_REQUIRED', `Enter the ${l.paymentMode === 'dd' ? 'draft' : 'cheque'} number.`, 400, `lines[${i}].instrumentNo`);
      }
    });

    const allocs: Alloc[][] = [], settled = new Map<string, ReturnType<typeof parseMoney>>();
    for (let i = 0; i < lines.length; i++) allocs.push(await this.bills(tx, companyId, input.date, lines[i], i, byId.get(lines[i].ledgerId)!, settled, excludeId));
    const costs = await this.costs(tx, companyId, lines, (id) => byId.get(id)!.cost_centre_applicable);
    return { type, fy: fyOf(input.date, co.fyStartMonth).label, allocs, costs };
  }

  /** Checks each line's cost split (Tally's rule: in every category used, it adds up to the line) and signs it like the line. */
  private async costs(tx: Tx, companyId: string, lines: ParsedLine[], applicable: (ledgerId: string) => boolean): Promise<Cost[][]> {
    const ids = [...new Set(lines.flatMap((l) => (l.costs ?? []).map((c) => c.centreId)))];
    const centres = ids.length
      ? await tx.selectFrom('cost_centres as c').innerJoin('cost_categories as k', 'k.id', 'c.category_id')
        .select(['c.id', 'c.category_id', 'k.name as category']).where('c.company_id', '=', companyId).where('c.active', '=', true).where('c.id', 'in', ids).execute()
      : [];
    const byId = new Map(centres.map((c) => [c.id, c]));
    return lines.map((l, i) => {
      const f = `lines[${i}].costs`, cs = l.costs ?? [];
      if (!cs.length) return [];
      if (!applicable(l.ledgerId)) throw new AppError('COSTS_NOT_ALLOWED', "This ledger doesn't use cost centres. Turn them on for the ledger first.", 400, f);
      cs.forEach((c, m) => {
        if (!byId.has(c.centreId)) throw new AppError('COST_CENTRE_NOT_FOUND', 'Cost centre not found.', 404, `${f}[${m}].centreId`);
      });
      const gap = costSplitGaps(l.signed, cs.map((c) => ({ categoryId: byId.get(c.centreId)!.category_id, amount: c.amount })))[0];
      if (gap) {
        const name = centres.find((c) => c.category_id === gap.categoryId)!.category;
        throw new AppError('COST_SPLIT_MISMATCH',
          `${name} adds up to ${inr(gap.allocated)}, but the line is ${inr(toMoneyString(parseMoney(l.signed).abs()))}.`, 400, f);
      }
      const neg = parseMoney(l.signed).isNegative();
      return cs.map((c) => ({ centre_id: c.centreId, amount: neg ? toMoneyString(parseMoney(c.amount).neg()) : c.amount }));
    });
  }

  private async bills(tx: Tx, companyId: string, date: string, l: ParsedLine, i: number,
    led: { billwise: boolean; default_credit_days: number | null }, settled: Map<string, ReturnType<typeof parseMoney>>, excludeId?: string): Promise<Alloc[]> {
    const f = `lines[${i}]`;
    const bills = l.bills ?? [];
    const signed = parseMoney(l.signed), neg = signed.isNegative(), abs = signed.abs();
    if (!led.billwise) {
      if (bills.length) throw new AppError('BILLS_NOT_ALLOWED', "This ledger isn't tracked bill by bill.", 400, `${f}.bills`);
      return [];
    }
    // Tally behaviour: a bill-wise line with no bills is parked on account.
    if (!bills.length) return [{ kind: 'on_account', bill_name: 'On Account', bill_date: date, due_date: null, amount: l.signed, fx_amount: l.fx ? fxSigned(l.fx) : null }];
    const sum = bills.reduce((s, b) => s.plus(parseMoney(b.amount)), parseMoney('0'));
    if (!sum.eq(abs)) {
      throw new AppError('BILL_ALLOC_MISMATCH',
        `Bill amounts add up to ${inr(toMoneyString(sum))}, but the line is ${inr(toMoneyString(abs))}.`, 400, `${f}.bills`);
    }
    const out: Alloc[] = [];
    for (let m = 0; m < bills.length; m++) {
      const b = bills[m], bf = `${f}.bills[${m}].billName`;
      const amount = toMoneyString(neg ? parseMoney(b.amount).neg() : parseMoney(b.amount));
      const fx_amount = b.fxAmount ? (neg ? '-' : '') + b.fxAmount : null;
      if (b.kind === 'on_account') {
        out.push({ kind: b.kind, bill_name: b.billName ?? 'On Account', bill_date: date, due_date: null, amount, fx_amount });
        continue;
      }
      if (!b.billName) throw new AppError('BILL_NAME_REQUIRED', 'Enter a bill name.', 400, bf);
      if (b.kind === 'agst_ref') {
        const bal = await this.billPending(tx, companyId, l.ledgerId, b.billName, excludeId);
        if (bal.isZero()) throw new AppError('BILL_NOT_FOUND', `No open bill ${b.billName} for this party.`, 400, bf);
        // Must settle the bill: opposite sign, and cumulative (within this voucher) not above what is pending.
        const k = `${l.ledgerId}|${b.billName}`;
        const total = (settled.get(k) ?? parseMoney('0')).plus(parseMoney(b.amount));
        settled.set(k, total);
        if (bal.isNegative() === neg || total.gt(bal.abs())) {
          throw new AppError('BILL_OVER_SETTLED', `Bill ${b.billName} has only ${inr(toMoneyString(bal.abs()))} pending.`,
            400, `${f}.bills[${m}].amount`);
        }
      }
      const due = b.kind === 'new_ref'
        ? (b.dueDate ?? (led.default_credit_days != null ? addDays(date, led.default_credit_days) : null)) : (b.dueDate ?? null);
      out.push({ kind: b.kind, bill_name: b.billName, bill_date: date, due_date: due, amount, fx_amount });
    }
    return out;
  }

  private async insertLines(tx: Tx, ctx: RequestCtx, voucherId: string, _date: string, allocs: Alloc[][], lines: ParsedLine[], costs: Cost[][] = []) {
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      const { id } = await tx.insertInto('voucher_entries').values({
        org_id: ctx.orgId, company_id: ctx.companyId!, voucher_id: voucherId, line_no: i + 1, ledger_id: l.ledgerId,
        amount: l.signed, line_narration: l.narration ?? null, instrument_no: l.instrumentNo ?? null,
        instrument_date: l.instrumentDate ?? null, payment_mode: l.paymentMode ?? null,
        ...(l.fx ? { fx_currency: l.fx.currency, fx_amount: fxSigned(l.fx), fx_rate: l.fx.rate, fx_rate_date: l.fx.rateDate, fx_rate_source: l.fx.rateSource } : {}),
      }).returning('id').executeTakeFirstOrThrow();
      if (allocs[i].length) {
        await tx.insertInto('bill_allocations').values(allocs[i].map((a) => ({
          org_id: ctx.orgId, company_id: ctx.companyId!, entry_id: id, party_ledger_id: l.ledgerId,
          kind: a.kind as any, bill_name: a.bill_name, bill_date: a.bill_date, due_date: a.due_date, amount: a.amount, fx_amount: a.fx_amount ?? null,
        }))).execute();
      }
      if (costs[i]?.length) {
        await tx.insertInto('cost_allocations').values(costs[i].map((c, k) => ({
          org_id: ctx.orgId, company_id: ctx.companyId!, entry_id: id, centre_id: c.centre_id, seq: k + 1, amount: c.amount,
        }))).execute();
      }
    }
  }

  private async render(tx: Tx, ctx: RequestCtx, v: VRow): Promise<VoucherOut> {
    const entries = await tx.selectFrom('voucher_entries as e').innerJoin('ledgers as l', 'l.id', 'e.ledger_id')
      .select(['e.id', 'e.ledger_id', 'l.name', 'e.amount', 'e.line_narration', 'e.instrument_no', 'e.payment_mode', ymd('e.instrument_date').as('instrument_date'),
        'e.fx_currency', 'e.fx_amount', 'e.fx_rate', ymd('e.fx_rate_date').as('fx_rate_date'), 'e.fx_rate_source'])
      .where('e.voucher_id', '=', v.id).orderBy('e.line_no').execute();
    const allocs = entries.length
      ? await tx.selectFrom('bill_allocations').select(['entry_id', 'kind', 'bill_name', 'amount', 'fx_amount', ymd('due_date').as('due_date')])
        .where('entry_id', 'in', entries.map((e) => e.id)).orderBy('bill_name').execute()
      : [];
    const costs = entries.length
      ? await tx.selectFrom('cost_allocations as a').innerJoin('cost_centres as c', 'c.id', 'a.centre_id')
        .select(['a.entry_id', 'a.centre_id', 'c.name', 'c.category_id', 'a.amount']).where('a.entry_id', 'in', entries.map((e) => e.id)).orderBy('a.seq').execute()
      : [];
    const of = v.reversal_of_id ? await tx.selectFrom('vouchers').select(['id', 'number']).where('id', '=', v.reversal_of_id).executeTakeFirst() : undefined;
    const by = await this.liveReversal(tx, v.id);
    let dr = parseMoney('0'), cr = parseMoney('0');
    const lines = entries.map((e): LineOut => {
      const a = parseMoney(e.amount);
      if (a.isNegative()) cr = cr.plus(a.neg()); else dr = dr.plus(a);
      const bills: BillOut[] = allocs.filter((x) => x.entry_id === e.id).map((x) => ({
        kind: x.kind, billName: x.bill_name, dueDate: x.due_date, amount: toMoneyString(parseMoney(x.amount).abs()),
        ...(x.fx_amount ? { fxAmount: toMoneyString(parseMoney(x.fx_amount).abs()) } : {}),
      }));
      const cs: CostOut[] = costs.filter((x) => x.entry_id === e.id).map((x) => ({
        centreId: x.centre_id, centreName: x.name, categoryId: x.category_id, amount: toMoneyString(parseMoney(x.amount).abs()),
      }));
      return {
        ledgerId: e.ledger_id, ledgerName: e.name, ...splitDrCr(e.amount), bills, costs: cs,
        ...(e.fx_currency ? { fx: { currency: e.fx_currency, ...splitDrCr(e.fx_amount!), rate: e.fx_rate!, rateDate: e.fx_rate_date, rateSource: e.fx_rate_source! } } : {}),
        ...(e.line_narration ? { narration: e.line_narration } : {}),
        ...(e.instrument_no ? { instrumentNo: e.instrument_no } : {}),
        ...(e.instrument_date ? { instrumentDate: e.instrument_date } : {}),
        ...(e.payment_mode ? { paymentMode: e.payment_mode as PaymentMode } : {}),
      };
    });
    return {
      id: v.id, voucherTypeId: v.voucher_type_id, number: v.number, fy: v.fy, date: v.date,
      ...(v.narration ? { narration: v.narration } : {}), ...(v.party_ledger_id ? { partyLedgerId: v.party_ledger_id } : {}),
      status: v.status, version: v.version, source: v.source, warnings: [], lines,
      ...(of ? { reversalOf: of } : {}), ...(by ? { reversedBy: by } : {}),
      totals: { dr: toMoneyString(dr), cr: toMoneyString(cr) },
    };
  }
}
