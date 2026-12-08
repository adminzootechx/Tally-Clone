import { Body, Controller, Get, Inject, Param, Patch, Post, Query } from '@nestjs/common';
import { Kysely, sql, Transaction } from 'kysely';
import { recordEdit } from '../audit/edit-log';
import { Ctx, Requires, RequestCtx } from '../auth/current';
import { AppError } from '../common/app-error';
import { asOfOf, optStr, str, UUID } from '../common/validate';
import { DB } from '../db/database';
import type { Treatment } from '../db/schema';
import { withOrgTx } from '../db/tx';

const notFound = () => new AppError('NOT_FOUND', 'Not found.', 404);
const bad = (field: string, message: string) => new AppError('BAD_REQUEST', message, 400, field);
const TREATMENTS: Treatment[] = ['taxable', 'exempt', 'nil_rated', 'non_gst'];

/** A rate as a decimal string between 0 and 100, at most six places. */
function rateOf(v: unknown, field: string): string {
  if (typeof v !== 'string' || !/^\d{1,3}(\.\d{1,6})?$/.test(v) || parseFloat(v) > 100) {
    throw bad(field, 'Enter the rate as a percentage between 0 and 100, like "18" or "0.25".');
  }
  return v;
}

/**
 * The GST rate of a tax class on a date: the company override when set, otherwise the pack row valid that day.
 * Untaxed treatments are zero. Throws when a taxable class has no rate on that date, rather than guessing.
 */
export async function gstRateOn(tx: Transaction<DB>, companyId: string, taxClassId: string, date: string) {
  const c = await tx.selectFrom('tax_classes').select(['name', 'default_treatment', 'pack_code', 'override_rate'])
    .where('id', '=', taxClassId).where('company_id', '=', companyId).executeTakeFirst();
  if (!c) throw notFound();
  if (c.default_treatment !== 'taxable') return { rate: '0', cessRate: '0', treatment: c.default_treatment, source: null };
  if (c.override_rate !== null) return { rate: trim(c.override_rate), cessRate: '0', treatment: c.default_treatment, source: 'company override' };
  const p = c.pack_code === null ? undefined : await tx.selectFrom('pack_gst_rates').select(['rate', 'cess_rate', 'source'])
    .where('code', '=', c.pack_code).where('valid_from', '<=', date)
    .where((w) => w.or([w('valid_to', 'is', null), w('valid_to', '>=', date)])).executeTakeFirst();
  if (!p) throw new AppError('NO_GST_RATE', `${c.name} has no GST rate on ${date}. Choose another tax class or set a rate.`, 409, 'taxClassId');
  return { rate: trim(p.rate), cessRate: trim(p.cess_rate), treatment: c.default_treatment, source: p.source };
}
const trim = (s: string) => s.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');

const BCOLS = (tx: Transaction<DB>) => tx.selectFrom('branches as b').leftJoin('gst_registrations as r', 'r.id', 'b.gst_registration_id')
  .select(['b.id', 'b.name', 'b.address', 'b.state_code as stateCode', 'b.gst_registration_id as gstRegistrationId',
    'r.gstin', 'b.is_default as isDefault', 'b.active', 'b.version']);
const TCOLS = (tx: Transaction<DB>) => tx.selectFrom('tax_classes').select(['id', 'name', 'kind', 'hsn_sac as hsnSac',
  'default_treatment as treatment', 'pack_code as packCode', 'override_rate as overrideRate', 'active', 'version']);

@Controller('companies/:companyId')
export class BranchesTaxController {
  constructor(@Inject(DB) private readonly db: Kysely<DB>) {}

  // ---------- branches ----------
  @Get('branches')
  branches(@Ctx() ctx: RequestCtx) {
    return withOrgTx(this.db, ctx.orgId, (tx) => BCOLS(tx).where('b.company_id', '=', ctx.companyId!)
      .orderBy('b.is_default', 'desc').orderBy('b.name').execute());
  }

  @Post('branches') @Requires('company.manage')
  createBranch(@Ctx() ctx: RequestCtx, @Body() b: any) {
    const name = str(b, 'name', 80);
    const address = optStr(b, 'address', 500) ?? null;
    return withOrgTx(this.db, ctx.orgId, async (tx) => {
      let state: string;
      let regId: string | null = null;
      if (b?.gstRegistrationId != null) {
        if (typeof b.gstRegistrationId !== 'string' || !UUID.test(b.gstRegistrationId)) throw bad('gstRegistrationId', 'Choose a GSTIN.');
        const r = await tx.selectFrom('gst_registrations').select(['id', 'state_code']).where('id', '=', b.gstRegistrationId)
          .where('company_id', '=', ctx.companyId!).executeTakeFirst();
        if (!r) throw bad('gstRegistrationId', 'Choose a GSTIN.');
        regId = r.id; state = r.state_code;
      } else {
        const regs = await tx.selectFrom('gst_registrations').select('id').where('company_id', '=', ctx.companyId!).limit(1).executeTakeFirst();
        if (regs) throw bad('gstRegistrationId', 'This company is GST-registered: choose the GSTIN the branch belongs to.');
        if (typeof b?.stateCode !== 'string' || !/^[0-9]{2}$/.test(b.stateCode)) throw bad('stateCode', 'Enter a two-digit state code.');
        state = b.stateCode;
      }
      const { id } = await dup(tx.insertInto('branches').values({
        org_id: ctx.orgId, company_id: ctx.companyId!, name, address, state_code: state, gst_registration_id: regId,
      }).returning('id').executeTakeFirstOrThrow(), name);
      const after = await BCOLS(tx).where('b.id', '=', id).executeTakeFirstOrThrow();
      await recordEdit(tx, ctx, { companyId: ctx.companyId!, entity: 'branch', entityId: id, action: 'create', after });
      return after;
    });
  }

  /** Name, address, active and default can change; the GSTIN a branch belongs to never does. */
  @Patch('branches/:id') @Requires('company.manage')
  patchBranch(@Ctx() ctx: RequestCtx, @Param('id') id: string, @Body() b: any) {
    if (!UUID.test(id)) throw notFound();
    const name = b?.name === undefined ? undefined : str(b, 'name', 80);
    const address = optStr(b, 'address', 500);
    for (const k of ['active', 'isDefault']) if (b?.[k] !== undefined && typeof b[k] !== 'boolean') throw bad(k, `${k} must be true or false.`);
    return withOrgTx(this.db, ctx.orgId, async (tx) => {
      const before = await BCOLS(tx).where('b.id', '=', id).where('b.company_id', '=', ctx.companyId!).modifyEnd(sql`for update of b`).executeTakeFirst();
      if (!before) throw notFound();
      if (b?.gstRegistrationId !== undefined && b.gstRegistrationId !== before.gstRegistrationId) {
        throw new AppError('BRANCH_GSTIN_FIXED', "A branch can't move to another GSTIN. Add a new branch instead.", 409, 'gstRegistrationId');
      }
      if (b?.isDefault === false && before.isDefault) throw bad('isDefault', 'Make another branch the default instead.');
      if (b?.active === false && (before.isDefault || b?.isDefault)) throw new AppError('DEFAULT_BRANCH', "The default branch can't be made inactive.", 409, 'active');
      if (b?.isDefault === true && !before.isDefault) {
        await tx.updateTable('branches').set({ is_default: false }).where('company_id', '=', ctx.companyId!).where('is_default', '=', true).execute();
      }
      const set: Record<string, unknown> = { version: before.version + 1 };
      if (name !== undefined) set.name = name;
      if (address !== undefined) set.address = address;
      if (b?.active !== undefined) set.active = b.active;
      if (b?.isDefault === true) set.is_default = true;
      await dup(tx.updateTable('branches').set(set).where('id', '=', id).execute(), name ?? before.name);
      const after = await BCOLS(tx).where('b.id', '=', id).executeTakeFirstOrThrow();
      await recordEdit(tx, ctx, { companyId: ctx.companyId!, entity: 'branch', entityId: id, action: 'alter', before, after });
      return after;
    });
  }

  // ---------- tax classes ----------
  /** Each class with the rate in force on `asOf` (today when absent). */
  @Get('tax-classes')
  taxClasses(@Ctx() ctx: RequestCtx, @Query('asOf') asOf?: string) {
    const d = asOfOf(asOf);
    return withOrgTx(this.db, ctx.orgId, async (tx) => {
      const rows = await TCOLS(tx).where('company_id', '=', ctx.companyId!).orderBy('name').execute();
      return Promise.all(rows.map(async (r) => {
        try { return { ...r, rateOn: d, ...(await gstRateOn(tx, ctx.companyId!, r.id, d)) }; } catch (e) {
          if (e instanceof AppError && e.code === 'NO_GST_RATE') return { ...r, rateOn: d, rate: null, cessRate: null, source: null };
          throw e;
        }
      }));
    });
  }

  @Get('tax-classes/:id/rate')
  rate(@Ctx() ctx: RequestCtx, @Param('id') id: string, @Query('date') date?: string) {
    if (!UUID.test(id)) throw notFound();
    const d = asOfOf(date);
    return withOrgTx(this.db, ctx.orgId, async (tx) => ({ date: d, ...(await gstRateOn(tx, ctx.companyId!, id, d)) }));
  }

  @Get('gst-rate-pack')
  pack() {
    return this.db.selectFrom('pack_gst_rates').select(['code', 'rate', 'cess_rate as cessRate',
      sql<string>`to_char(valid_from, 'YYYY-MM-DD')`.as('validFrom'), sql<string | null>`to_char(valid_to, 'YYYY-MM-DD')`.as('validTo'),
      'source', 'reviewed_by as reviewedBy']).orderBy('code').orderBy('valid_from').execute();
  }

  @Post('tax-classes') @Requires('masters.manage')
  createTaxClass(@Ctx() ctx: RequestCtx, @Body() b: any) {
    const name = str(b, 'name', 80);
    const f = taxFields(b);
    return withOrgTx(this.db, ctx.orgId, async (tx) => {
      const treatment = f.treatment ?? 'taxable';
      await checkTax(tx, treatment, f.packCode ?? null, f.overrideRate ?? null);
      const { id } = await dup(tx.insertInto('tax_classes').values({
        org_id: ctx.orgId, company_id: ctx.companyId!, name, kind: f.kind ?? 'goods', hsn_sac: f.hsnSac ?? null,
        default_treatment: treatment, pack_code: f.packCode ?? null, override_rate: f.overrideRate ?? null,
      }).returning('id').executeTakeFirstOrThrow(), name);
      const after = await TCOLS(tx).where('id', '=', id).executeTakeFirstOrThrow();
      await recordEdit(tx, ctx, { companyId: ctx.companyId!, entity: 'tax_class', entityId: id, action: 'create', after });
      return after;
    });
  }

  @Patch('tax-classes/:id') @Requires('masters.manage')
  patchTaxClass(@Ctx() ctx: RequestCtx, @Param('id') id: string, @Body() b: any) {
    if (!UUID.test(id)) throw notFound();
    const name = b?.name === undefined ? undefined : str(b, 'name', 80);
    const f = taxFields(b);
    if (b?.active !== undefined && typeof b.active !== 'boolean') throw bad('active', 'active must be true or false.');
    return withOrgTx(this.db, ctx.orgId, async (tx) => {
      const before = await TCOLS(tx).where('id', '=', id).where('company_id', '=', ctx.companyId!).forUpdate().executeTakeFirst();
      if (!before) throw notFound();
      const treatment = f.treatment ?? before.treatment;
      const untaxed = treatment !== 'taxable';
      const packCode = untaxed ? null : f.packCode !== undefined ? f.packCode : before.packCode;
      const overrideRate = untaxed ? null : f.overrideRate !== undefined ? f.overrideRate : before.overrideRate;
      await checkTax(tx, treatment, packCode, overrideRate);
      const set: Record<string, unknown> = { version: before.version + 1, default_treatment: treatment, pack_code: packCode, override_rate: overrideRate };
      if (name !== undefined) set.name = name;
      if (f.kind !== undefined) set.kind = f.kind;
      if (f.hsnSac !== undefined) set.hsn_sac = f.hsnSac;
      if (b?.active !== undefined) set.active = b.active;
      await dup(tx.updateTable('tax_classes').set(set).where('id', '=', id).execute(), name ?? before.name);
      const after = await TCOLS(tx).where('id', '=', id).executeTakeFirstOrThrow();
      await recordEdit(tx, ctx, { companyId: ctx.companyId!, entity: 'tax_class', entityId: id, action: 'alter', before, after });
      return after;
    });
  }
}

function taxFields(b: any) {
  const f: { kind?: 'goods' | 'service'; hsnSac?: string | null; treatment?: Treatment; packCode?: string | null; overrideRate?: string | null } = {};
  if (b?.kind !== undefined) { if (b.kind !== 'goods' && b.kind !== 'service') throw bad('kind', 'kind must be goods or service.'); f.kind = b.kind; }
  if (b?.hsnSac !== undefined) {
    if (b.hsnSac !== null && (typeof b.hsnSac !== 'string' || !/^[0-9]{4,8}$/.test(b.hsnSac))) throw bad('hsnSac', 'HSN or SAC is 4 to 8 digits.');
    f.hsnSac = b.hsnSac;
  }
  if (b?.treatment !== undefined) { if (!TREATMENTS.includes(b.treatment)) throw bad('treatment', `treatment must be one of: ${TREATMENTS.join(', ')}.`); f.treatment = b.treatment; }
  if (b?.packCode !== undefined) { if (b.packCode !== null && typeof b.packCode !== 'string') throw bad('packCode', 'Choose a rate from the GST pack.'); f.packCode = b.packCode; }
  if (b?.overrideRate !== undefined) f.overrideRate = b.overrideRate === null ? null : rateOf(b.overrideRate, 'overrideRate');
  return f;
}

async function checkTax(tx: Transaction<DB>, treatment: Treatment, packCode: string | null, overrideRate: string | null) {
  if (treatment !== 'taxable') {
    if (packCode !== null || overrideRate !== null) throw bad('treatment', `A ${treatment.replace('_', '-')} class has no rate.`);
    return;
  }
  if (packCode === null && overrideRate === null) throw bad('packCode', 'Choose a rate from the GST pack, or set your own.');
  if (packCode !== null) {
    const p = await tx.selectFrom('pack_gst_rates').select('code').where('code', '=', packCode).limit(1).executeTakeFirst();
    if (!p) throw bad('packCode', `There is no ${packCode} in the GST pack.`);
  }
}

async function dup<T>(p: Promise<T>, name: string): Promise<T> {
  try { return await p; } catch (e: any) {
    if (e?.code === '23505' && /_company_name$/.test(e.constraint)) throw new AppError('DUPLICATE_NAME', `${name} already exists.`, 409, 'name');
    throw e;
  }
}

