import { Body, Controller, Get, Headers, HttpCode, Inject, Param, Patch, Post, Query } from '@nestjs/common';
import { fyOf, MoneyError, parseMoney, parseQty, round2, toMoneyString } from '@bahi/shared';
import { Kysely, sql, Transaction } from 'kysely';
import { recordEdit } from '../audit/edit-log';
import { Ctx, Requires, RequestCtx } from '../auth/current';
import { AppError } from '../common/app-error';
import { asOfOf, isoDate, isUnique, str, UUID } from '../common/validate';
import { DB } from '../db/database';
import { withOrgTx } from '../db/tx';
import { PostingService } from '../vouchers/posting.service';
import { checkDate } from '../vouchers/rules';
import { assertStock, stockValuation } from './stock.service';

type Tx = Transaction<DB>;
const notFound = () => new AppError('NOT_FOUND', 'Not found.', 404);
const bad = (m: string, f?: string) => new AppError('BAD_REQUEST', m, 400, f);
const amount = <T>(fn: () => T, field: string): T => {
  try { return fn(); } catch (e) {
    if (e instanceof MoneyError) throw new AppError('INVALID_AMOUNT', e.message, 400, e.field ?? field);
    throw e;
  }
};
const opt = (b: any, k: string, max: number) => (b?.[k] === undefined || b[k] === null || b[k] === '' ? null : str(b, k, max));

const ICOLS = (tx: Tx) => tx.selectFrom('items').select([
  'id', 'code', 'name', 'kind', 'unit', 'hsn', 'gst_rate as gstRate', 'cess_rate as cessRate', 'valuation',
  'opening_qty as openingQty', 'opening_value as openingValue', 'active',
]);

function itemFields(b: any) {
  const kind = b?.kind ?? 'goods';
  if (kind !== 'goods' && kind !== 'service') throw bad('kind must be goods or service.', 'kind');
  const valuation = b?.valuation ?? 'average';
  if (valuation !== 'average' && valuation !== 'fifo') throw bad('valuation must be average or fifo.', 'valuation');
  const rate = (k: string) => amount(() => {
    const d = parseQty(b?.[k] === undefined || b[k] === '' ? '0' : b[k], k);
    if (d.gt(100)) throw new MoneyError(k);
    return d.toString();
  }, k);
  const hsn = opt(b, 'hsn', 8);
  if (hsn && !/^\d{4,8}$/.test(hsn)) throw bad('HSN or SAC is 4 to 8 digits.', 'hsn');
  const openingQty = amount(() => parseQty(b?.openingQty || '0', 'openingQty'), 'openingQty');
  const openingValue = amount(() => parseMoney(b?.openingValue || '0'), 'openingValue');
  if (openingValue.isNegative()) throw new AppError('INVALID_AMOUNT', 'Enter an amount like 1234.50.', 400, 'openingValue');
  if (kind === 'service' && !(openingQty.isZero() && openingValue.isZero())) throw bad("A service can't have opening stock.", 'openingQty');
  if (openingQty.isZero() && !openingValue.isZero()) throw bad('Enter the opening quantity too.', 'openingQty');
  return {
    name: str(b, 'name'), code: opt(b, 'code', 30), unit: str(b, 'unit', 12), kind, valuation, hsn,
    gst_rate: rate('gstRate'), cess_rate: rate('cessRate'), opening_qty: openingQty.toString(), opening_value: toMoneyString(openingValue),
  } as const;
}
const dup = (e: any, name: string): never => {
  if (isUnique(e)) throw new AppError('DUPLICATE_NAME', `An item called ${name}, or with this code, already exists.`, 409, 'name');
  throw e;
};

@Controller('companies/:companyId')
export class StockController {
  constructor(@Inject(DB) private readonly db: Kysely<DB>, private readonly posting: PostingService) {
    // Cancelling a purchase must not leave later issues without stock.
    // A correction posts its new movements next, and checks stock once both are in place.
    posting.onCancel.push(async (tx, ctx, voucherId, replacing) => {
      if (replacing) return;
      const has = await tx.selectFrom('stock_moves').select('seq').where('voucher_id', '=', voucherId).limit(1).executeTakeFirst();
      if (has) await assertStock(tx, ctx.companyId!);
    });
  }

  // ---------- items ----------
  @Get('items')
  list(@Ctx() ctx: RequestCtx) {
    return withOrgTx(this.db, ctx.orgId, (tx) => ICOLS(tx).where('company_id', '=', ctx.companyId!).orderBy('name').execute());
  }

  @Post('items') @Requires('masters.manage')
  create(@Ctx() ctx: RequestCtx, @Body() b: any) {
    const f = itemFields(b);
    return withOrgTx(this.db, ctx.orgId, async (tx) => {
      await this.openingAllowed(tx, ctx, f.opening_qty);
      const { id } = await tx.insertInto('items').values({ org_id: ctx.orgId, company_id: ctx.companyId!, ...f })
        .returning('id').executeTakeFirstOrThrow();
      const after = await ICOLS(tx).where('id', '=', id).executeTakeFirstOrThrow();
      await recordEdit(tx, ctx, { companyId: ctx.companyId!, entity: 'item', entityId: id, action: 'create', after });
      return after;
    }).catch((e) => dup(e, f.name));
  }

  @Patch('items/:id') @Requires('masters.manage')
  patch(@Ctx() ctx: RequestCtx, @Param('id') id: string, @Body() b: any) {
    if (!UUID.test(id)) throw notFound();
    return withOrgTx(this.db, ctx.orgId, async (tx) => {
      await this.posting.lockCompany(tx, ctx);
      const before = await ICOLS(tx).where('id', '=', id).where('company_id', '=', ctx.companyId!).forUpdate().executeTakeFirst();
      if (!before) throw notFound();
      const f = itemFields({ ...before, ...b });
      const active = b?.active === undefined ? before.active : b.active;
      if (typeof active !== 'boolean') throw bad('active must be true or false.', 'active');
      const changed = f.opening_qty !== parseQty(before.openingQty).toString() || f.opening_value !== before.openingValue;
      if (changed) await this.openingAllowed(tx, ctx, '1');
      const used = await tx.selectFrom('stock_moves').select('seq').where('item_id', '=', id).limit(1).executeTakeFirst();
      if (used && (f.kind !== before.kind || f.unit !== before.unit || f.valuation !== before.valuation)) {
        throw new AppError('ITEM_IN_USE', "This item has movements. Its kind, unit and valuation can't change.", 409);
      }
      await tx.updateTable('items').set({ ...f, active }).where('id', '=', id).execute();
      if (changed) await assertStock(tx, ctx.companyId!);
      const after = await ICOLS(tx).where('id', '=', id).executeTakeFirstOrThrow();
      await recordEdit(tx, ctx, { companyId: ctx.companyId!, entity: 'item', entityId: id, action: 'alter', before, after });
      return after;
    }).catch((e) => dup(e, String(b?.name)));
  }

  /** Opening stock belongs to the first day of the books; a locked period freezes it. */
  private async openingAllowed(tx: Tx, ctx: RequestCtx, qty: string) {
    if (Number(qty) === 0) return;
    const c = await tx.selectFrom('companies').select('locked_until').where('id', '=', ctx.companyId!).executeTakeFirstOrThrow();
    if (c.locked_until) throw new AppError('PERIOD_LOCKED', "Opening stock can't change after a period is locked.", 400, 'openingQty');
  }

  // ---------- stock journal: consume, produce, write off ----------
  @Post('stock-journals') @Requires('voucher.create') @HttpCode(201)
  journal(@Ctx() ctx: RequestCtx, @Body() b: any, @Headers('idempotency-key') key?: string) {
    const date = isoDate(b?.date, 'date');
    const side = (k: 'consume' | 'produce') => {
      const xs = b?.[k] ?? [];
      if (!Array.isArray(xs) || xs.length > 200) throw bad(`${k} must be a list.`, k);
      return xs.map((x: any, i: number) => {
        if (typeof x?.itemId !== 'string' || !UUID.test(x.itemId)) throw bad('Choose an item.', `${k}[${i}].itemId`);
        const q = (f: string, v: unknown) => amount(() => {
          const d = parseQty(v, f);
          if (d.isZero()) throw new MoneyError(f);
          return d.toString();
        }, f);
        return {
          itemId: x.itemId as string, qty: q(`${k}[${i}].qty`, x.qty),
          share: k === 'produce' && x.share !== undefined ? q(`${k}[${i}].share`, x.share) : null,
        };
      });
    };
    const consume = side('consume'), produce = side('produce');
    if (!consume.length && !produce.length) throw bad('Add at least one item.', 'consume');
    if (produce.some((p) => p.share) && !produce.every((p) => p.share)) throw bad('Give a share for every item produced, or for none.', 'produce');
    const addCost = amount(() => parseMoney(b?.addCost || '0'), 'addCost');
    if (addCost.isNegative() || (!produce.length && !addCost.isZero())) throw bad('Extra cost needs an item to be added to.', 'addCost');
    return this.saveDoc(ctx, key, { kind: 'journal', date, narration: opt(b, 'narration', 1000), addCost: toMoneyString(addCost), against: null },
      async () => [
        ...consume.map((c) => ({ kind: 'consume' as const, item_id: c.itemId, qty: c.qty, value: null, share: null })),
        ...produce.map((p) => ({ kind: 'produce' as const, item_id: p.itemId, qty: p.qty, value: null, share: p.share })),
      ]);
  }

  // ---------- landed cost on a purchase ----------
  @Post('landed-costs') @Requires('voucher.create') @HttpCode(201)
  landed(@Ctx() ctx: RequestCtx, @Body() b: any, @Headers('idempotency-key') key?: string) {
    const date = isoDate(b?.date, 'date');
    if (typeof b?.voucherId !== 'string' || !UUID.test(b.voucherId)) throw bad('Choose a purchase.', 'voucherId');
    const total = amount(() => parseMoney(b?.amount), 'amount');
    if (total.lte(0)) throw new AppError('INVALID_AMOUNT', 'Enter an amount like 1234.50.', 400, 'amount');
    return this.saveDoc(ctx, key, { kind: 'landed_cost', date, narration: opt(b, 'narration', 1000), addCost: '0.00', against: b.voucherId },
      async (tx) => {
        const { rows } = await sql<{ item_id: string; qty: string; value: string; date: string }>`
          select m.item_id, sum(m.qty)::text as qty, sum(m.value)::text as value, to_char(v.date, 'YYYY-MM-DD') as date
          from stock_moves m join vouchers v on v.id = m.voucher_id
          where m.company_id = ${ctx.companyId!} and m.voucher_id = ${b.voucherId} and m.kind = 'in' and v.status = 'active'
          group by 1, 4 order by 1`.execute(tx);
        if (!rows.length) throw new AppError('NO_GOODS', 'That purchase has no stock items.', 400, 'voucherId');
        if (date < rows[0].date) throw bad("Landed cost can't be dated before the purchase.", 'date');
        // Shared by purchase value, or by quantity when the goods were free; the last line takes the rest.
        const zero = parseMoney('0.00');
        const byValue = rows.some((r) => !parseMoney(r.value).isZero());
        const w = rows.map((r) => (byValue ? parseMoney(r.value) : parseQty(r.qty)));
        const all = w.reduce((a, x) => a.plus(x), zero);
        let rest = total;
        return rows.map((r, i) => {
          const v = i === rows.length - 1 ? rest : round2(total.times(w[i]).div(all));
          rest = rest.minus(v);
          return { kind: 'cost' as const, item_id: r.item_id, qty: r.qty, value: toMoneyString(v), share: null };
        });
      });
  }

  @Post('stock-docs/:id/cancel') @HttpCode(200) @Requires('voucher.cancel')
  cancelDoc(@Ctx() ctx: RequestCtx, @Param('id') id: string) {
    if (!UUID.test(id)) throw notFound();
    return withOrgTx(this.db, ctx.orgId, async (tx) => {
      const co = await this.posting.lockCompany(tx, ctx);
      const d = await tx.selectFrom('stock_docs').select(['id', 'number', 'status', sql<string>`to_char(date, 'YYYY-MM-DD')`.as('date')])
        .where('id', '=', id).where('company_id', '=', ctx.companyId!).forUpdate().executeTakeFirst();
      if (!d) throw notFound();
      const linked = await tx.selectFrom('trade_docs').select('id').where('company_id', '=', ctx.companyId!).where('stock_doc_id', '=', id).executeTakeFirst();
      if (linked) throw new AppError('LINKED_DOCUMENT', 'Cancel this note from Sales or Purchases so its order links stay consistent.', 409);
      if (d.status === 'cancelled') throw new AppError('VOUCHER_CANCELLED', 'This is already cancelled.', 409);
      checkDate(d.date, co, false);
      await tx.updateTable('stock_docs').set({ status: 'cancelled' }).where('id', '=', id).execute();
      await assertStock(tx, ctx.companyId!);
      const after = { ...d, status: 'cancelled' };
      await recordEdit(tx, ctx, { companyId: ctx.companyId!, entity: 'stock_doc', entityId: id, action: 'cancel', before: d, after });
      return after;
    });
  }

  @Get('stock-docs')
  async docs(@Ctx() ctx: RequestCtx, @Query() q: Record<string, string | undefined>) {
    const limit = Math.min(Math.max(parseInt(q.limit ?? '200', 10) || 200, 1), 200);
    let cur: [string, string, string] | null = null;
    if (q.cursor) {
      try {
        const c = JSON.parse(Buffer.from(q.cursor, 'base64url').toString());
        if (!Array.isArray(c) || c.length !== 3 || typeof c[0] !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(c[0]) || typeof c[1] !== 'string' || isNaN(Date.parse(c[1])) || typeof c[2] !== 'string' || !UUID.test(c[2])) throw 0;
        cur = [c[0], c[1], c[2]];
      } catch { throw new AppError('BAD_CURSOR', 'Invalid cursor.', 400, 'cursor'); }
    }
    const rows = await withOrgTx(this.db, ctx.orgId, (tx) => tx.selectFrom('stock_docs')
      .select(['id', 'kind', 'number', 'narration', 'add_cost as addCost', 'status', sql<string>`to_char(date, 'YYYY-MM-DD')`.as('date'), sql<string>`created_at::text`.as('createdAt')])
      .where('company_id', '=', ctx.companyId!)
      .$if(!!cur, (x) => x.where(sql<boolean>`(date, created_at, id) < (${cur![0]}::date, ${cur![1]}::timestamptz, ${cur![2]}::uuid)`))
      .orderBy('date', 'desc').orderBy('created_at', 'desc').orderBy('id', 'desc').limit(limit + 1).execute());
    const page = rows.slice(0, limit), last = page[page.length - 1];
    return { data: page.map(({ createdAt, ...r }) => r), meta: { nextCursor: rows.length > limit ? Buffer.from(JSON.stringify([last.date, last.createdAt, last.id])).toString('base64url') : null } };
  }

  // ---------- report ----------
  @Get('reports/stock') @Requires('report.view')
  report(@Ctx() ctx: RequestCtx, @Query('asOf') asOf?: string) {
    const d = asOfOf(asOf);
    return withOrgTx(this.db, ctx.orgId, async (tx) => {
      const { v, items } = await stockValuation(tx, ctx.companyId!, d);
      return {
        rows: items.filter((i) => i.kind === 'goods').map((i) => {
          const x = v.items.get(i.id);
          return { itemId: i.id, name: i.name, unit: i.unit, qty: x?.qty ?? '0', rate: x?.rate ?? '0', value: x?.value ?? '0.00' };
        }),
        total: v.total, unabsorbedLandedCost: v.unabsorbed,
      };
    });
  }

  private async saveDoc(ctx: RequestCtx, key: string | undefined,
    d: { kind: 'journal' | 'landed_cost'; date: string; narration: string | null; addCost: string; against: string | null },
    moves: (tx: Tx) => Promise<{ kind: 'consume' | 'produce' | 'cost'; item_id: string; qty: string; value: string | null; share: string | null }[]>) {
    if (!key || !UUID.test(key)) throw new AppError('IDEMPOTENCY_KEY_REQUIRED', 'Missing Idempotency-Key header.', 400);
    const companyId = ctx.companyId!;
    return withOrgTx(this.db, ctx.orgId, async (tx) => {
      const co = await this.posting.lockCompany(tx, ctx);
      const seen = await tx.selectFrom('stock_docs').select(['id', 'number']).where('company_id', '=', companyId)
        .where('idempotency_key', '=', key).executeTakeFirst();
      if (seen) return seen;
      checkDate(d.date, co);
      const ms = await moves(tx);
      const ids = [...new Set(ms.map((m) => m.item_id))];
      const found = await tx.selectFrom('items').select('id').where('company_id', '=', companyId).where('kind', '=', 'goods')
        .where('id', 'in', ids).execute();
      if (found.length !== ids.length) throw new AppError('ITEM_NOT_FOUND', 'Choose stock items only.', 404, 'lines');
      const fy = fyOf(d.date, co.fyStartMonth).label;
      const { n } = await tx.selectFrom('stock_docs').select(sql<number>`count(*)::int + 1`.as('n'))
        .where('company_id', '=', companyId).where('kind', '=', d.kind).where('fy', '=', fy).executeTakeFirstOrThrow();
      const number = `${d.kind === 'journal' ? 'SJ' : 'LC'}/${String(n).padStart(4, '0')}`;
      const { id } = await tx.insertInto('stock_docs').values({
        org_id: ctx.orgId, company_id: companyId, kind: d.kind, number, fy, date: d.date, narration: d.narration, add_cost: d.addCost,
        against_voucher_id: d.against, idempotency_key: key, created_by_user_id: ctx.userId,
      }).returning('id').executeTakeFirstOrThrow();
      await tx.insertInto('stock_moves').values(ms.map((m) => ({
        org_id: ctx.orgId, company_id: companyId, stock_doc_id: id, voucher_id: null, date: d.date, of_voucher_id: null, ...m,
      }))).execute();
      await assertStock(tx, companyId);
      await recordEdit(tx, ctx, { companyId, entity: 'stock_doc', entityId: id, action: 'create', after: { number, ...d, moves: ms } });
      return { id, number };
    });
  }
}
