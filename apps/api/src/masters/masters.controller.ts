import { Body, Controller, Delete, Get, Inject, Param, Patch, Post, Query } from '@nestjs/common';
import { fromDrCr, MoneyError, parseMoney, splitDrCr, todayIST, toMoneyString } from '@bahi/shared';
import { Kysely, sql, Transaction } from 'kysely';
import { recordEdit } from '../audit/edit-log';
import { Ctx, Requires, RequestCtx } from '../auth/current';
import { AppError } from '../common/app-error';
import { asOfOf, optStr as opt, str, UUID } from '../common/validate';
import { DB } from '../db/database';
import { withOrgTx } from '../db/tx';
import { isValidGstin } from './gstin';
import { ledgerBalances } from '../reports/balances';
import { ledgerBalance } from './ledgers.service';

const notFound = () => new AppError('NOT_FOUND', 'Not found.', 404);
/** Maps a unique-violation to a friendly 409. */
async function guard<T>(p: Promise<T>, map: Record<string, AppError>): Promise<T> {
  try { return await p; } catch (e: any) {
    if (e?.code === '23505' && map[e.constraint]) throw map[e.constraint];
    throw e;
  }
}

const GCOLS = (tx: Transaction<DB>) => tx.selectFrom('groups').select([
  'id', 'name', 'parent_id as parentId', 'nature', 'affects_gross_profit as affectsGrossProfit',
  'behaves_as as behavesAs', 'is_system as isSystem', 'cash_flow as cashFlow',
]);
const LCOLS = (tx: Transaction<DB>) => tx.selectFrom('ledgers').select([
  'id', 'name', 'alias', 'code', 'group_id as groupId', 'opening_amount as openingAmount', 'billwise',
  'default_credit_days as defaultCreditDays', 'gstin', 'party_state_code as partyStateCode',
  'bank_account_no_last4 as bankAccountNoLast4', 'address', 'credit_limit as creditLimit', 'active', 'is_system as isSystem', 'role', 'party_id as partyId',
  'cost_centre_applicable as costCentres', 'currency',
]);

const balanceOf = async (tx: Transaction<DB>, id: string, asOf = todayIST()) => splitDrCr(toMoneyString(await ledgerBalance(tx, id, asOf)));
const SYSTEM_GROUP = () => new AppError('SYSTEM_GROUP', 'Built-in groups can be renamed but not moved or deleted.', 409);

@Controller('companies/:companyId')
export class MastersController {
  constructor(@Inject(DB) private readonly db: Kysely<DB>) {}

  // ---------- groups ----------
  @Get('groups')
  listGroups(@Ctx() ctx: RequestCtx) {
    return withOrgTx(this.db, ctx.orgId, (tx) =>
      GCOLS(tx).where('company_id', '=', ctx.companyId!).orderBy('name').execute());
  }

  @Post('groups') @Requires('masters.manage')
  createGroup(@Ctx() ctx: RequestCtx, @Body() b: any) {
    const name = str(b, 'name');
    return withOrgTx(this.db, ctx.orgId, async (tx) => {
      const parent = await this.parentOf(tx, ctx, b?.parentId);
      const { id } = await guard(tx.insertInto('groups').values({
        org_id: ctx.orgId, company_id: ctx.companyId!, name, parent_id: parent.id, nature: parent.nature,
        affects_gross_profit: parent.affects_gross_profit, behaves_as: parent.behaves_as,
      }).returning('id').executeTakeFirstOrThrow(), dupGroup(name));
      const after = await GCOLS(tx).where('id', '=', id).executeTakeFirstOrThrow();
      await recordEdit(tx, ctx, { companyId: ctx.companyId!, entity: 'group', entityId: id, action: 'create', after });
      return after;
    });
  }

  @Patch('groups/:id') @Requires('masters.manage')
  patchGroup(@Ctx() ctx: RequestCtx, @Param('id') id: string, @Body() b: any) {
    if (!UUID.test(id)) throw notFound();
    const name = b?.name === undefined ? undefined : str(b, 'name');
    return withOrgTx(this.db, ctx.orgId, async (tx) => {
      const before = await GCOLS(tx).where('id', '=', id).where('company_id', '=', ctx.companyId!).forUpdate().executeTakeFirst();
      if (!before) throw notFound();
      const moving = b?.parentId !== undefined && b.parentId !== before.parentId;
      if (moving && before.isSystem) throw SYSTEM_GROUP();
      if (name !== undefined) {
        await guard(tx.updateTable('groups').set({ name }).where('id', '=', id).execute(), dupGroup(name));
      }
      if (b?.cashFlow !== undefined) {
        if (b.cashFlow !== null && !['operating', 'investing', 'financing'].includes(b.cashFlow)) {
          throw new AppError('BAD_REQUEST', 'Choose operating, investing or financing, or null to follow the parent group.', 400, 'cashFlow');
        }
        await tx.updateTable('groups').set({ cash_flow: b.cashFlow }).where('id', '=', id).execute();
      }
      if (moving) {
        const parent = await this.parentOf(tx, ctx, b.parentId);
        if (parent.nature !== before.nature) {
          throw new AppError('BAD_REQUEST', "A group can't be moved under a different nature.", 400, 'parentId');
        }
        const { rows } = await sql<{ id: string }>`
          with recursive d as (select id from groups where id = ${id} union all
            select g.id from groups g join d on g.parent_id = d.id) select id from d`.execute(tx);
        const subtree = rows.map((r) => r.id);
        if (subtree.includes(parent.id)) throw new AppError('BAD_REQUEST', "A group can't move under itself.", 400, 'parentId');
        if (parent.behaves_as !== 'sundry_debtor' && parent.behaves_as !== 'sundry_creditor') {
          const bw = await tx.selectFrom('ledgers').select('id').where('group_id', 'in', subtree)
            .where('active', '=', true).where('billwise', '=', true).limit(1).executeTakeFirst();
          if (bw) {
            throw new AppError('BILLWISE_LEDGERS_IN_GROUP',
              'This group has bill-wise ledgers. Turn off bill-by-bill on them before moving it.', 409, 'parentId');
          }
        }
        await tx.updateTable('groups').set({ parent_id: parent.id }).where('id', '=', id).execute();
        await tx.updateTable('groups').set({ affects_gross_profit: parent.affects_gross_profit, behaves_as: parent.behaves_as })
          .where('id', 'in', subtree).execute();
      }
      const after = await GCOLS(tx).where('id', '=', id).executeTakeFirstOrThrow();
      await recordEdit(tx, ctx, { companyId: ctx.companyId!, entity: 'group', entityId: id, action: 'alter', before, after });
      return after;
    });
  }

  @Delete('groups/:id') @Requires('masters.manage')
  deleteGroup(@Ctx() ctx: RequestCtx, @Param('id') id: string) {
    if (!UUID.test(id)) throw notFound();
    return withOrgTx(this.db, ctx.orgId, async (tx) => {
      const before = await GCOLS(tx).where('id', '=', id).where('company_id', '=', ctx.companyId!).forUpdate().executeTakeFirst();
      if (!before) throw notFound();
      if (before.isSystem) throw SYSTEM_GROUP();
      const kids = await tx.selectFrom('groups').select('id').where('parent_id', '=', id).limit(1).executeTakeFirst();
      const led = await tx.selectFrom('ledgers').select('id').where('group_id', '=', id).limit(1).executeTakeFirst();
      if (kids || led) throw new AppError('GROUP_IN_USE', 'This group has sub-groups or ledgers. Move or delete them first.', 409);
      await tx.deleteFrom('groups').where('id', '=', id).execute();
      await recordEdit(tx, ctx, { companyId: ctx.companyId!, entity: 'group', entityId: id, action: 'delete', before });
      return { id };
    });
  }

  private async partyOf(tx: Transaction<DB>, ctx: RequestCtx, partyId: string) {
    const p = await tx.selectFrom('parties').select('id').where('id', '=', partyId).where('company_id', '=', ctx.companyId!).executeTakeFirst();
    if (!p) throw new AppError('BAD_REQUEST', 'Choose a party.', 400, 'partyId');
    return p.id;
  }

  /** A debtor or creditor ledger made without a party joins the party of the same name, or makes one. */
  private async partyForLedger(tx: Transaction<DB>, ctx: RequestCtx, ledgerId: string, name: string,
    behaves: 'sundry_debtor' | 'sundry_creditor', f: ReturnType<typeof fields>) {
    const kind = behaves === 'sundry_debtor' ? 'customer' : 'supplier';
    let party = await tx.selectFrom('parties').select(['id', 'kinds']).where('company_id', '=', ctx.companyId!)
      .where(sql<boolean>`lower(name) = lower(${name})`).executeTakeFirst();
    if (party) {
      if (!party.kinds.includes(kind)) await tx.updateTable('parties').set({ kinds: [...party.kinds, kind] }).where('id', '=', party.id).execute();
    } else {
      const pan = f.gstin && /^[A-Z]{5}[0-9]{4}[A-Z]$/.test(f.gstin.slice(2, 12)) ? f.gstin.slice(2, 12) : null;
      party = await tx.insertInto('parties').values({
        org_id: ctx.orgId, company_id: ctx.companyId!, name, kinds: [kind], pan,
        credit_days: f.defaultCreditDays ?? null, credit_limit: f.creditLimit ?? null,
      }).returning(['id', 'kinds']).executeTakeFirstOrThrow();
      if (f.gstin) {
        const taken = await tx.selectFrom('party_registrations').select('id').where('company_id', '=', ctx.companyId!).where('gstin', '=', f.gstin).executeTakeFirst();
        if (!taken) await tx.insertInto('party_registrations').values({ org_id: ctx.orgId, company_id: ctx.companyId!, party_id: party.id, gstin: f.gstin, state_code: f.gstin.slice(0, 2) }).execute();
      }
      if (f.address) await tx.insertInto('party_addresses').values({ org_id: ctx.orgId, company_id: ctx.companyId!, party_id: party.id, address: f.address, state_code: f.partyStateCode ?? null, is_default: true }).execute();
      await recordEdit(tx, ctx, { companyId: ctx.companyId!, entity: 'party', entityId: party.id, action: 'create', after: { id: party.id, name, kinds: [kind], fromLedger: ledgerId } });
    }
    await tx.updateTable('ledgers').set({ party_id: party.id }).where('id', '=', ledgerId).execute();
  }

  private async parentOf(tx: Transaction<DB>, ctx: RequestCtx, parentId: unknown) {
    const bad = () => new AppError('BAD_REQUEST', 'Choose a parent group.', 400, 'parentId');
    if (typeof parentId !== 'string' || !UUID.test(parentId)) throw bad();
    const p = await tx.selectFrom('groups').select(['id', 'nature', 'affects_gross_profit', 'behaves_as'])
      .where('id', '=', parentId).where('company_id', '=', ctx.companyId!).executeTakeFirst();
    if (!p) throw bad();
    return p;
  }

  @Get('voucher-types')
  voucherTypes(@Ctx() ctx: RequestCtx) {
    return withOrgTx(this.db, ctx.orgId, (tx) => tx.selectFrom('voucher_types')
      .select(['id', 'base_type as baseType', 'name', 'prefix', 'numbering', 'gst_registration_id as gstRegistrationId'])
      .where('company_id', '=', ctx.companyId!).orderBy('name').execute());
  }

  // ---------- ledgers ----------
  @Get('ledgers')
  listLedgers(@Ctx() ctx: RequestCtx) {
    return withOrgTx(this.db, ctx.orgId, async (tx) => {
      const rows = await LCOLS(tx).where('company_id', '=', ctx.companyId!).orderBy('name').execute();
      const bal = await ledgerBalances(tx, ctx.companyId!, { to: todayIST() });
      return rows.map((r) => ({ ...r, balance: splitDrCr(toMoneyString(bal.get(r.id)!)) }));
    });
  }

  // Declared before ledgers/:id so "search" is not read as an id.
  @Get('ledgers/search')
  search(@Ctx() ctx: RequestCtx, @Query('q') qRaw: unknown = '', @Query('limit') limit?: string, @Query('context') context = 'any') {
    const q = typeof qRaw === 'string' ? qRaw : '';
    const n = Math.min(Math.max(parseInt(limit ?? '8', 10) || 8, 1), 50);
    const like = q.replace(/[\\%_]/g, '\\$&');
    const ctxFilter: ('bank' | 'cash' | 'sundry_debtor' | 'sundry_creditor')[] | null = context === 'bank_cash' ? ['bank', 'cash']
      : context === 'party' ? ['sundry_debtor', 'sundry_creditor', 'cash', 'bank'] : null;
    return withOrgTx(this.db, ctx.orgId, async (tx) => {
      let qb = tx.selectFrom('ledgers as l').innerJoin('groups as g', 'g.id', 'l.group_id')
        .select(['l.id', 'l.name', 'g.name as groupName'])
        .where('l.company_id', '=', ctx.companyId!).where('l.active', '=', true)
        .where(sql<boolean>`(l.name ilike ${'%' + like + '%'} or l.alias ilike ${'%' + like + '%'} or l.code ilike ${'%' + like + '%'})`);
      if (ctxFilter) qb = qb.where('g.behaves_as', 'in', ctxFilter);
      const rows = await qb.orderBy(sql`coalesce(lower(l.code) = lower(${q}), false)`, 'desc')
        .orderBy(sql`(l.name ilike ${like + "%"} or coalesce(l.alias ilike ${like + "%"}, false))`, 'desc')
        .orderBy(sql`greatest(similarity(l.name, ${q}), similarity(coalesce(l.alias, ''), ${q}))`, 'desc')
        .orderBy('l.name').limit(n).execute();
      return Promise.all(rows.map(async (r) => ({ ...r, balance: await balanceOf(tx, r.id) })));
    });
  }

  @Get('ledgers/:id')
  getLedger(@Ctx() ctx: RequestCtx, @Param('id') id: string, @Query('asOf') asOf?: string) {
    if (!UUID.test(id)) throw notFound();
    const d = asOfOf(asOf);
    return withOrgTx(this.db, ctx.orgId, async (tx) => {
      const l = await LCOLS(tx).where('id', '=', id).where('company_id', '=', ctx.companyId!).executeTakeFirst();
      if (!l) throw notFound();
      return { ...l, balance: await balanceOf(tx, id, d) };
    });
  }

  @Post('ledgers') @Requires('masters.manage')
  createLedger(@Ctx() ctx: RequestCtx, @Body() b: any) {
    const name = str(b, 'name');
    const f = fields(b);
    return withOrgTx(this.db, ctx.orgId, async (tx) => {
      const group = await this.groupOf(tx, ctx, b?.groupId);
      const opening = f.opening ?? '0.00';
      const billwise = f.billwise ?? false;
      check(group, opening, billwise, f.creditLimit);
      checkCurrency(group, f.currency ?? null, opening);
      const { id } = await guard(tx.insertInto('ledgers').values({
        org_id: ctx.orgId, company_id: ctx.companyId!, group_id: group.id, name, alias: f.alias ?? null, code: f.code ?? null,
        opening_amount: opening, billwise, default_credit_days: f.defaultCreditDays ?? null, cost_centre_applicable: f.costCentres ?? false, currency: f.currency ?? null,
        gstin: f.gstin ?? null, party_state_code: f.partyStateCode ?? null, bank_account_no_last4: f.bankAccountNoLast4 ?? null, address: f.address ?? null, credit_limit: f.creditLimit ?? null,
        party_id: f.partyId ? await this.partyOf(tx, ctx, f.partyId) : null,
      }).returning('id').executeTakeFirstOrThrow(), dupLedger(name, f.code));
      if (!f.partyId && (group.behaves_as === 'sundry_debtor' || group.behaves_as === 'sundry_creditor')) {
        await this.partyForLedger(tx, ctx, id, name, group.behaves_as, f);
      }
      const after = await LCOLS(tx).where('id', '=', id).executeTakeFirstOrThrow();
      await recordEdit(tx, ctx, { companyId: ctx.companyId!, entity: 'ledger', entityId: id, action: 'create', after });
      return after;
    });
  }

  @Patch('ledgers/:id') @Requires('masters.manage')
  patchLedger(@Ctx() ctx: RequestCtx, @Param('id') id: string, @Body() b: any) {
    if (!UUID.test(id)) throw notFound();
    const name = b?.name === undefined ? undefined : str(b, 'name');
    const f = fields(b);
    if (b?.active !== undefined && typeof b.active !== 'boolean') throw new AppError('BAD_REQUEST', 'active must be true or false.', 400, 'active');
    return withOrgTx(this.db, ctx.orgId, async (tx) => {
      const before = await LCOLS(tx).where('id', '=', id).where('company_id', '=', ctx.companyId!).forUpdate().executeTakeFirst();
      if (!before) throw notFound();
      if (before.isSystem && b?.groupId !== undefined && b.groupId !== before.groupId) {
        throw new AppError('SYSTEM_LEDGER_GROUP', "Built-in ledgers can't be moved to another group.", 409, 'groupId');
      }
      if ((before.isSystem || before.role) && b?.active === false) {
        throw new AppError('SYSTEM_LEDGER_INACTIVE', "Built-in ledgers can't be made inactive.", 409, 'active');
      }
      if (b?.active === false) {
        const tax = await tx.selectFrom('gst_tax_ledgers').select('ledger_id').where('ledger_id', '=', id).executeTakeFirst();
        if (tax) throw new AppError('SYSTEM_LEDGER_INACTIVE', "GST ledgers can't be made inactive.", 409, 'active');
      }
      const group = await this.groupOf(tx, ctx, b?.groupId ?? before.groupId);
      const opening = f.opening ?? before.openingAmount;
      const billwise = f.billwise ?? before.billwise;
      // A ledger moved out of the debtors loses its limit with the move.
      const leaving = group.behaves_as !== 'sundry_debtor' && f.creditLimit === undefined;
      check(group, opening, billwise, f.creditLimit);
      if (!billwise && (await sql`select 1 from opening_bills where ledger_id = ${id} limit 1`.execute(tx)).rows.length) {
        throw new AppError('LEDGER_HAS_OPENING_BILLS', 'Remove the opening bills before turning off bill-by-bill.', 409, 'billwise');
      }
      const currency = f.currency === undefined ? before.currency : f.currency;
      checkCurrency(group, currency, opening);
      if (currency !== before.currency && (await sql`select 1 from voucher_entries where ledger_id = ${id} limit 1`.execute(tx)).rows.length) {
        throw new AppError('CURRENCY_IN_USE', "This ledger has entries, so its currency can't change. Open a new ledger for the other currency.", 409, 'currency');
      }
      const set: Record<string, unknown> = { group_id: group.id, opening_amount: opening, billwise, currency };
      if (name !== undefined) set.name = name;
      if (b?.active !== undefined) set.active = b.active;
      if (f.alias !== undefined) set.alias = f.alias;
      if (f.code !== undefined) set.code = f.code;
      if (f.defaultCreditDays !== undefined) set.default_credit_days = f.defaultCreditDays;
      if (f.costCentres !== undefined) {
        if (!f.costCentres && before.costCentres && (await sql`select 1 from cost_allocations a join voucher_entries e on e.id = a.entry_id
            where e.ledger_id = ${id} limit 1`.execute(tx)).rows.length) {
          throw new AppError('LEDGER_HAS_COSTS', 'Entries on this ledger are split across cost centres. Keep cost centres on.', 409, 'costCentres');
        }
        set.cost_centre_applicable = f.costCentres;
      }
      if (f.gstin !== undefined) set.gstin = f.gstin;
      if (f.partyStateCode !== undefined) set.party_state_code = f.partyStateCode;
      if (f.bankAccountNoLast4 !== undefined) set.bank_account_no_last4 = f.bankAccountNoLast4;
      if (f.address !== undefined) set.address = f.address;
      if (f.partyId !== undefined) set.party_id = f.partyId === null ? null : await this.partyOf(tx, ctx, f.partyId);
      if (f.creditLimit !== undefined) set.credit_limit = f.creditLimit;
      else if (leaving) set.credit_limit = null;
      await guard(tx.updateTable('ledgers').set(set).where('id', '=', id).execute(), dupLedger(name ?? before.name, f.code));
      const after = await LCOLS(tx).where('id', '=', id).executeTakeFirstOrThrow();
      await recordEdit(tx, ctx, { companyId: ctx.companyId!, entity: 'ledger', entityId: id, action: 'alter', before, after });
      return after;
    });
  }

  @Delete('ledgers/:id') @Requires('masters.manage')
  deleteLedger(@Ctx() ctx: RequestCtx, @Param('id') id: string) {
    if (!UUID.test(id)) throw notFound();
    return withOrgTx(this.db, ctx.orgId, async (tx) => {
      const before = await LCOLS(tx).where('id', '=', id).where('company_id', '=', ctx.companyId!).forUpdate().executeTakeFirst();
      if (!before) throw notFound();
      if (before.isSystem || before.role) throw new AppError('SYSTEM_LEDGER', "Built-in ledgers can't be deleted.", 409);
      // Unused ledgers are removed outright (frees the name); anything referenced must be made inactive instead.
      const used = await sql<{ x: number }>`
        select 1 as x where exists (select 1 from voucher_entries where ledger_id = ${id})
          or exists (select 1 from vouchers where party_ledger_id = ${id})
          or exists (select 1 from bill_allocations where party_ledger_id = ${id})
          or exists (select 1 from opening_bills where ledger_id = ${id})
          or exists (select 1 from gst_tax_ledgers where ledger_id = ${id})
          or exists (select 1 from invoice_lines where ledger_id = ${id})`.execute(tx);
      if (used.rows.length) throw new AppError('LEDGER_IN_USE', 'This ledger has vouchers. Mark it inactive instead.', 409);
      await tx.deleteFrom('ledgers').where('id', '=', id).execute();
      await recordEdit(tx, ctx, { companyId: ctx.companyId!, entity: 'ledger', entityId: id, action: 'delete', before });
      return { id };
    });
  }

  private async groupOf(tx: Transaction<DB>, ctx: RequestCtx, groupId: unknown) {
    const bad = () => new AppError('BAD_REQUEST', 'Choose a group.', 400, 'groupId');
    if (typeof groupId !== 'string' || !UUID.test(groupId)) throw bad();
    const g = await tx.selectFrom('groups').select(['id', 'nature', 'behaves_as'])
      .where('id', '=', groupId).where('company_id', '=', ctx.companyId!).executeTakeFirst();
    if (!g) throw bad();
    return g;
  }
}

const dupGroup = (name: string) => ({
  groups_company_name: new AppError('DUPLICATE_NAME', `A group called ${name} already exists.`, 409, 'name'),
});
const dupLedger = (name: string, code?: string | null) => ({
  ledgers_company_name: new AppError('DUPLICATE_NAME', `A ledger called ${name} already exists.`, 409, 'name'),
  ledgers_company_id_code_key: new AppError('DUPLICATE_CODE', `Code ${code} is already used.`, 409, 'code'),
});

/** Only balances owed or held are kept in another currency, and they are brought in by a journal so each has its rate. */
function checkCurrency(group: { nature: string }, currency: string | null, opening: string) {
  if (!currency) return;
  if (group.nature !== 'asset' && group.nature !== 'liability') throw new AppError('BAD_REQUEST', 'Only an asset or liability ledger can be kept in another currency.', 400, 'currency');
  if (!parseMoney(opening).isZero()) throw new AppError('FX_OPENING', 'Bring in a foreign opening balance with a journal, so it has its amount and rate.', 400, 'currency');
}

function check(group: { nature: string; behaves_as: string | null }, opening: string, billwise: boolean, creditLimit?: string | null) {
  if (creditLimit != null && group.behaves_as !== 'sundry_debtor') {
    throw new AppError('CREDIT_LIMIT_NOT_ALLOWED', 'A credit limit is only for sundry debtors.', 400, 'creditLimit');
  }
  if (+opening !== 0 && (group.nature === 'income' || group.nature === 'expense')) {
    throw new AppError('OPENING_NOT_ALLOWED', "Income and expense ledgers can't have an opening balance.", 400, 'openingDr');
  }
  if (billwise && group.behaves_as !== 'sundry_debtor' && group.behaves_as !== 'sundry_creditor') {
    throw new AppError('BILLWISE_NOT_ALLOWED', 'Bill-wise tracking is only for sundry debtors and creditors.', 400, 'billwise');
  }
}

/** Validates and normalises the optional ledger fields; `undefined` means "not supplied". */
function fields(b: any) {
  const bad = (code: string, msg: string, field: string) => new AppError(code, msg, 400, field);
  let opening: string | undefined;
  if (b?.openingDr != null || b?.openingCr != null) {
    const raw = b.openingDr ?? b.openingCr;
    try {
      if (b.openingDr != null && b.openingCr != null) throw new MoneyError('openingDr');
      if (typeof raw === 'string' && raw.startsWith('-')) throw new MoneyError('openingDr');
      opening = toMoneyString(fromDrCr(b.openingDr ?? undefined, b.openingCr ?? undefined));
    } catch (e) {
      if (e instanceof MoneyError) throw bad(e.code, e.message, e.field ?? (b.openingDr != null ? 'openingDr' : 'openingCr'));
      throw e;
    }
  }
  if (b?.billwise !== undefined && typeof b.billwise !== 'boolean') throw bad('BAD_REQUEST', 'billwise must be true or false.', 'billwise');
  if (b?.costCentres !== undefined && typeof b.costCentres !== 'boolean') throw bad('BAD_REQUEST', 'costCentres must be true or false.', 'costCentres');
  const currency = b?.currency === undefined ? undefined : b.currency === null || b.currency === '' || b.currency === 'INR' ? null : b.currency;
  if (currency && (typeof currency !== 'string' || !/^[A-Z]{3}$/.test(currency))) throw bad('BAD_REQUEST', 'Enter a currency code like USD.', 'currency');
  const code = opt(b, 'code', 30);
  const gstinRaw = opt(b, 'gstin', 50);
  const gstin = gstinRaw ? gstinRaw.toUpperCase() : gstinRaw;
  if (gstin && !isValidGstin(gstin)) {
    throw bad('INVALID_GSTIN', gstin.length !== 15
      ? `GSTIN has 15 characters; this has ${gstin.length}.` : "This GSTIN isn't valid. Check it for typos.", 'gstin');
  }
  const partyStateCode = opt(b, 'partyStateCode', 2);
  if (partyStateCode && !(/^\d{2}$/.test(partyStateCode) && +partyStateCode >= 1 && +partyStateCode <= 38)) {
    throw bad('INVALID_STATE', 'Enter a valid GST state code (01 to 38).', 'partyStateCode');
  }
  const last4 = opt(b, 'bankAccountNoLast4', 4);
  if (last4 && !/^\d{4}$/.test(last4)) throw bad('BAD_REQUEST', 'Enter the last 4 digits.', 'bankAccountNoLast4');
  const days = b?.defaultCreditDays;
  if (days != null && !(Number.isInteger(days) && days >= 0 && days <= 3650)) {
    throw bad('BAD_REQUEST', 'defaultCreditDays must be a whole number of days.', 'defaultCreditDays');
  }
  let creditLimit: string | null | undefined;
  if (b?.creditLimit !== undefined) {
    if (b.creditLimit === null || b.creditLimit === '') creditLimit = null;
    else if (typeof b.creditLimit === 'string' && /^\d{1,16}(\.\d{1,2})?$/.test(b.creditLimit)) creditLimit = toMoneyString(parseMoney(b.creditLimit));
    else throw bad('INVALID_AMOUNT', 'Enter a credit limit like 50000.00.', 'creditLimit');
  }
  const partyId = b?.partyId;
  if (partyId !== undefined && partyId !== null && (typeof partyId !== 'string' || !UUID.test(partyId))) throw bad('BAD_REQUEST', 'Choose a party.', 'partyId');
  return {
    partyId: partyId as string | null | undefined, creditLimit, opening, billwise: b?.billwise as boolean | undefined, code, gstin, partyStateCode, bankAccountNoLast4: last4,
    address: opt(b, 'address', 500), alias: opt(b, 'alias', 200), defaultCreditDays: days as number | null | undefined,
    costCentres: b?.costCentres as boolean | undefined, currency,
  };
}
