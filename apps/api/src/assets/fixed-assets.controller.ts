import { Body, Controller, Get, Inject, Param, Post, Query } from '@nestjs/common';
import { depreciationTo, parseMoney, toMoneyString } from '@bahi/shared';
import Decimal from 'decimal.js';
import { randomUUID } from 'crypto';
import { Kysely, sql, Transaction } from 'kysely';
import { recordEdit } from '../audit/edit-log';
import { Ctx, Requires, RequestCtx } from '../auth/current';
import { AppError } from '../common/app-error';
import { addDays, asOfOf, isoDate, optStr, str, UUID } from '../common/validate';
import { DB } from '../db/database';
import { withOrgTx } from '../db/tx';
import { PostingService } from '../vouchers/posting.service';
import { mapDbError, niceDate } from '../vouchers/rules';

type Tx = Transaction<DB>;
const notFound = () => new AppError('NOT_FOUND', 'Not found.', 404);
const ymd = (c: string) => sql<string>`to_char(${sql.ref(c)}, 'YYYY-MM-DD')`;
const COLS = (tx: Tx) => tx.selectFrom('fixed_assets').select([
  'id', 'name', 'tag', 'asset_ledger_id as assetLedgerId', 'depreciation_ledger_id as depreciationLedgerId', ymd('purchase_date').as('purchaseDate'),
  'cost', 'salvage', 'method', 'life_months as lifeMonths', 'rate_pct as ratePct', 'location', 'custodian', 'status',
  ymd('disposed_on').as('disposedOn'), ymd('depreciated_to').as('depreciatedTo'),
]);
type Asset = Awaited<ReturnType<ReturnType<typeof COLS>['executeTakeFirstOrThrow']>>;
const dep = (a: Asset, d: string) => depreciationTo({ cost: a.cost, salvage: a.salvage, purchaseDate: a.purchaseDate, method: a.method, lifeMonths: a.lifeMonths ?? 0, ratePct: a.ratePct ?? '0' }, d);
const money = (v: unknown, field: string, req: boolean) => {
  if (v === undefined || v === null || v === '') { if (req) throw new AppError('INVALID_AMOUNT', 'Enter an amount like 1234.50.', 400, field); return undefined; }
  if (typeof v !== 'string' || !/^\d{1,16}(\.\d{1,2})?$/.test(v)) throw new AppError('INVALID_AMOUNT', 'Enter an amount like 1234.50.', 400, field);
  return toMoneyString(parseMoney(v));
};

/** Fixed asset register (tag, place, custodian, life) and depreciation runs that post to the books. */
@Controller('companies/:companyId/fixed-assets')
export class FixedAssetsController {
  constructor(@Inject(DB) private readonly db: Kysely<DB>, private readonly posting: PostingService) {
    // A run can only be undone newest first, and only by cancelling it: that puts each asset back where it was.
    posting.onCancel.push(async (tx, _ctx, voucherId) => {
      const run = await tx.selectFrom('depreciation_runs').select(['id']).where('voucher_id', '=', voucherId).executeTakeFirst();
      if (!run) return;
      const lines = await tx.selectFrom('depreciation_lines').select(['asset_id', ymd('from_date').as('from'), ymd('to_date').as('to')]).where('run_id', '=', run.id).execute();
      for (const l of lines) {
        const later = await tx.selectFrom('depreciation_lines as l').innerJoin('depreciation_runs as r', 'r.id', 'l.run_id').innerJoin('vouchers as v', 'v.id', 'r.voucher_id')
          .select('l.id').where('l.asset_id', '=', l.asset_id).where('l.to_date', '>', l.to).where('v.status', '=', 'active').executeTakeFirst();
        if (later) throw new AppError('HAS_DEPENDENTS', 'A later depreciation run follows this one. Cancel that first.', 409);
        // Back to the day before this run began for the asset; null when the run started at purchase.
        const prev = await tx.selectFrom('fixed_assets').select(ymd('purchase_date').as('p')).where('id', '=', l.asset_id).executeTakeFirstOrThrow();
        await tx.updateTable('fixed_assets').set({ depreciated_to: l.from === prev.p ? null : addDays(l.from, -1) }).where('id', '=', l.asset_id).execute();
      }
    });
    posting.onReverse.push(async (tx, voucherId) => {
      if (await tx.selectFrom('depreciation_runs').select('id').where('voucher_id', '=', voucherId).executeTakeFirst()) {
        throw new AppError('DEPRECIATION_RUN', 'Cancel this depreciation run instead; that also resets the assets.', 409);
      }
    });
  }

  /** The register as at a date: cost, depreciation booked by then, and book value. */
  @Get() @Requires('report.view', 'masters.manage')
  list(@Ctx() ctx: RequestCtx, @Query('asOf') asOf?: string) {
    const d = asOfOf(asOf);
    return withOrgTx(this.db, ctx.orgId, async (tx) => {
      const assets = await COLS(tx).where('company_id', '=', ctx.companyId!).orderBy('purchase_date').orderBy('name').execute();
      const { rows } = await sql<{ asset_id: string; amount: string }>`
        select l.asset_id, sum(l.amount)::text as amount from depreciation_lines l join depreciation_runs r on r.id = l.run_id
          join vouchers v on v.id = r.voucher_id
        where l.company_id = ${ctx.companyId!} and v.status = 'active' and l.to_date <= ${d}::date group by l.asset_id`.execute(tx);
      const booked = new Map(rows.map((r) => [r.asset_id, parseMoney(r.amount)]));
      const t = { cost: new Decimal(0), depreciation: new Decimal(0) };
      const out = assets.filter((a) => a.purchaseDate <= d).map((a) => {
        const b = booked.get(a.id) ?? new Decimal(0), cost = parseMoney(a.cost);
        t.cost = t.cost.plus(cost); t.depreciation = t.depreciation.plus(b);
        return { ...a, depreciation: toMoneyString(b), bookValue: toMoneyString(cost.minus(b)) };
      });
      return { asOf: d, assets: out, totals: { cost: toMoneyString(t.cost), depreciation: toMoneyString(t.depreciation), bookValue: toMoneyString(t.cost.minus(t.depreciation)) } };
    });
  }

  @Post() @Requires('masters.manage')
  create(@Ctx() ctx: RequestCtx, @Body() b: any) {
    const name = str(b, 'name');
    const method = b?.method;
    if (method !== 'slm' && method !== 'wdv') throw new AppError('BAD_REQUEST', 'Choose straight line (slm) or written-down value (wdv).', 400, 'method');
    const lifeMonths = method === 'slm' ? b?.lifeMonths : null;
    if (method === 'slm' && !(Number.isInteger(lifeMonths) && lifeMonths >= 1 && lifeMonths <= 1200)) throw new AppError('BAD_REQUEST', 'Enter the useful life in months.', 400, 'lifeMonths');
    const ratePct = method === 'wdv' ? b?.ratePct : null;
    if (method === 'wdv' && !(typeof ratePct === 'string' && /^\d{1,3}(\.\d{1,2})?$/.test(ratePct) && +ratePct > 0 && +ratePct <= 100)) throw new AppError('BAD_REQUEST', 'Enter a yearly rate like 15.', 400, 'ratePct');
    const cost = money(b?.cost, 'cost', true)!, salvage = money(b?.salvage, 'salvage', false) ?? '0.00';
    if (parseMoney(cost).isZero()) throw new AppError('INVALID_AMOUNT', 'Enter what the asset cost.', 400, 'cost');
    if (parseMoney(salvage).gt(parseMoney(cost))) throw new AppError('BAD_REQUEST', 'Salvage value cannot be more than the cost.', 400, 'salvage');
    const purchaseDate = isoDate(b?.purchaseDate, 'purchaseDate');
    const tag = optStr(b, 'tag', 50) ?? null;
    return withOrgTx(this.db, ctx.orgId, async (tx) => {
      await this.ledger(tx, ctx, b?.assetLedgerId, 'asset', 'assetLedgerId');
      await this.ledger(tx, ctx, b?.depreciationLedgerId, 'expense', 'depreciationLedgerId');
      let id: string;
      try {
        id = (await tx.insertInto('fixed_assets').values({
          org_id: ctx.orgId, company_id: ctx.companyId!, name, tag, asset_ledger_id: b.assetLedgerId, depreciation_ledger_id: b.depreciationLedgerId,
          purchase_date: purchaseDate, cost, salvage, method, life_months: lifeMonths, rate_pct: ratePct,
          location: optStr(b, 'location', 200) ?? null, custodian: optStr(b, 'custodian', 200) ?? null,
        }).returning('id').executeTakeFirstOrThrow()).id;
      } catch (e: any) {
        if (e?.code === '23505' && String(e.constraint).includes('fixed_assets_tag')) throw new AppError('DUPLICATE_TAG', `Tag ${tag} is already on another asset.`, 409, 'tag');
        throw e;
      }
      const after = await COLS(tx).where('id', '=', id).executeTakeFirstOrThrow();
      await recordEdit(tx, ctx, { companyId: ctx.companyId!, entity: 'fixed_asset', entityId: id, action: 'create', after });
      return after;
    });
  }

  /** Marks an asset sold or scrapped; depreciation stops on that date. Book the sale itself as a voucher. */
  @Post(':id/dispose') @Requires('masters.manage')
  dispose(@Ctx() ctx: RequestCtx, @Param('id') id: string, @Body() b: any) {
    if (!UUID.test(id)) throw notFound();
    const date = isoDate(b?.date, 'date');
    return withOrgTx(this.db, ctx.orgId, async (tx) => {
      const before = await COLS(tx).where('id', '=', id).where('company_id', '=', ctx.companyId!).forUpdate().executeTakeFirst();
      if (!before) throw notFound();
      if (before.status === 'disposed') throw new AppError('ALREADY_DISPOSED', `${before.name} was disposed of on ${niceDate(before.disposedOn!)}.`, 409);
      if (date < before.purchaseDate) throw new AppError('BAD_REQUEST', 'Dispose on or after the purchase date.', 400, 'date');
      if (before.depreciatedTo && date < before.depreciatedTo) {
        throw new AppError('DEPRECIATED_PAST_DATE', `Depreciation already runs to ${niceDate(before.depreciatedTo)}. Cancel that run first.`, 409, 'date');
      }
      await tx.updateTable('fixed_assets').set({ status: 'disposed', disposed_on: date }).where('id', '=', id).execute();
      const after = await COLS(tx).where('id', '=', id).executeTakeFirstOrThrow();
      await recordEdit(tx, ctx, { companyId: ctx.companyId!, entity: 'fixed_asset', entityId: id, action: 'alter', before, after });
      return after;
    });
  }

  @Get('depreciation') @Requires('report.view', 'masters.manage')
  runs(@Ctx() ctx: RequestCtx) {
    return withOrgTx(this.db, ctx.orgId, (tx) => tx.selectFrom('depreciation_runs as r').innerJoin('vouchers as v', 'v.id', 'r.voucher_id')
      .select(['r.id', ymd('r.up_to').as('upTo'), 'r.voucher_id as voucherId', 'v.number', 'v.status'])
      .where('r.company_id', '=', ctx.companyId!).orderBy('r.up_to', 'desc').execute());
  }

  /** Posts depreciation from each asset's last run (or purchase) to `upTo`, or its disposal date if earlier: one journal. */
  @Post('depreciation') @Requires('voucher.create')
  async run(@Ctx() ctx: RequestCtx, @Body() b: any) {
    const upTo = isoDate(b?.upTo, 'upTo');
    try {
      return await withOrgTx(this.db, ctx.orgId, async (tx) => {
        const co = await this.posting.lockCompany(tx, ctx);
        const assets = await COLS(tx).where('company_id', '=', ctx.companyId!).where('purchase_date', '<=', upTo).forUpdate().execute();
        const shares = assets.flatMap((a) => {
          const to = a.disposedOn && a.disposedOn < upTo ? a.disposedOn : upTo;
          const from = a.depreciatedTo ? addDays(a.depreciatedTo, 1) : a.purchaseDate;
          if (from > to) return [];
          const amount = parseMoney(dep(a, to)).minus(a.depreciatedTo ? parseMoney(dep(a, a.depreciatedTo)) : 0);
          return amount.gt(0) ? [{ a, from, to, amount }] : [];
        });
        if (!shares.length) throw new AppError('NOTHING_TO_DEPRECIATE', `Every asset is depreciated up to ${niceDate(upTo)}.`, 409, 'upTo');
        const journal = await tx.selectFrom('voucher_types').select('id').where('company_id', '=', ctx.companyId!).where('base_type', '=', 'journal')
          .orderBy('name').executeTakeFirstOrThrow();
        // One debit per expense ledger, one credit per asset ledger: the journal reads like one a person would write.
        const names = new Map((await tx.selectFrom('ledgers').select(['id', 'name']).where('company_id', '=', ctx.companyId!)
          .where('id', 'in', shares.flatMap((s) => [s.a.assetLedgerId, s.a.depreciationLedgerId])).execute()).map((l) => [l.id, l.name]));
        const sum = (key: (s: (typeof shares)[number]) => string) => {
          const m = new Map<string, Decimal>();
          for (const s of shares) m.set(key(s), (m.get(key(s)) ?? new Decimal(0)).plus(s.amount));
          return [...m].sort(([x], [y]) => names.get(x)!.localeCompare(names.get(y)!));
        };
        const voucher = await this.posting.postDraft(tx, ctx, co, {
          typeId: journal.id, date: upTo, mode: 'accounting', idempotencyKey: randomUUID(), narration: `Depreciation up to ${niceDate(upTo)}`,
          lines: () => [
            ...sum((s) => s.a.depreciationLedgerId).map(([ledgerId, d]) => ({ ledgerId, signed: toMoneyString(d) })),
            ...sum((s) => s.a.assetLedgerId).map(([ledgerId, d]) => ({ ledgerId, signed: toMoneyString(d.neg()) })),
          ],
        });
        const run = await tx.insertInto('depreciation_runs').values({ org_id: ctx.orgId, company_id: ctx.companyId!, up_to: upTo, voucher_id: voucher.id })
          .returning('id').executeTakeFirstOrThrow();
        await tx.insertInto('depreciation_lines').values(shares.map((s) => ({
          org_id: ctx.orgId, company_id: ctx.companyId!, run_id: run.id, asset_id: s.a.id, from_date: s.from, to_date: s.to, amount: toMoneyString(s.amount),
        }))).execute();
        for (const s of shares) await tx.updateTable('fixed_assets').set({ depreciated_to: s.to }).where('id', '=', s.a.id).execute();
        return { runId: run.id, voucher };
      });
    } catch (e) { return mapDbError(e); }
  }

  private async ledger(tx: Tx, ctx: RequestCtx, id: unknown, nature: 'asset' | 'expense', field: string) {
    const l = typeof id === 'string' && UUID.test(id) ? await tx.selectFrom('ledgers as l').innerJoin('groups as g', 'g.id', 'l.group_id')
      .select(['g.nature', 'g.behaves_as']).where('l.id', '=', id).where('l.company_id', '=', ctx.companyId!).executeTakeFirst() : undefined;
    if (!l || l.nature !== nature || (nature === 'asset' && l.behaves_as)) {
      throw new AppError('BAD_REQUEST', nature === 'asset' ? 'Choose the asset ledger, such as one under Fixed Assets.' : 'Choose an expense ledger for depreciation.', 400, field);
    }
  }
}
