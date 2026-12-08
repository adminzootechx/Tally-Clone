import { Body, Controller, Delete, Get, Inject, Param, Patch, Post, Query } from '@nestjs/common';
import { MoneyError, parseMoney, toMoneyString } from '@bahi/shared';
import { Kysely, sql, Transaction } from 'kysely';
import { recordEdit } from '../audit/edit-log';
import { Ctx, Requires, RequestCtx } from '../auth/current';
import { AppError } from '../common/app-error';
import { isoDate, optStr, str, UUID } from '../common/validate';
import { DB } from '../db/database';
import type { PartyKind, RegType } from '../db/schema';
import { withOrgTx } from '../db/tx';
import { isValidGstin } from './gstin';

const KINDS: PartyKind[] = ['customer', 'supplier', 'job_worker', 'transporter', 'agent', 'lender', 'employee'];
const REG_TYPES: RegType[] = ['regular', 'composition', 'sez', 'uin', 'non_resident', 'tds', 'tcs'];
const PAN = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
const UDYAM = /^UDYAM-[A-Z]{2}-[0-9]{2}-[0-9]{7}$/;
const notFound = () => new AppError('NOT_FOUND', 'Not found.', 404);
const bad = (field: string, message: string) => new AppError('BAD_REQUEST', message, 400, field);

export interface RegInput { gstin: string; stateCode: string; regType: RegType; validFrom: string | null; validTo: string | null }
export interface AddrInput { kind: 'billing' | 'shipping'; label: string | null; address: string; stateCode: string | null; pincode: string | null; isDefault: boolean }

/** Reads and checks every field of a party body. Absent fields stay undefined so PATCH leaves them alone. */
export function partyFields(b: any) {
  const f: {
    kinds?: PartyKind[]; pan?: string | null; phone?: string | null; email?: string | null;
    msmeStatus?: 'micro' | 'small' | 'medium' | null; msmeNo?: string | null; msmeRegisteredOn?: string | null;
    creditDays?: number | null; creditLimit?: string | null; blocked?: boolean; active?: boolean;
    registrations?: RegInput[]; addresses?: AddrInput[];
  } = {};
  if (b?.kinds !== undefined) {
    if (!Array.isArray(b.kinds) || b.kinds.some((k: unknown) => !KINDS.includes(k as PartyKind))) {
      throw bad('kinds', `kinds must be a list of: ${KINDS.join(', ')}.`);
    }
    f.kinds = [...new Set(b.kinds as PartyKind[])];
  }
  const pan = optStr(b, 'pan', 10);
  if (pan) { if (!PAN.test(pan.toUpperCase())) throw new AppError('INVALID_PAN', "This PAN isn't valid. It looks like ABCDE1234F.", 400, 'pan'); f.pan = pan.toUpperCase(); }
  else if (pan === null) f.pan = null;
  f.phone = optStr(b, 'phone', 20);
  if (f.phone && !/^\+?[0-9 -]{6,20}$/.test(f.phone)) throw bad('phone', 'Enter a valid phone number.');
  f.email = optStr(b, 'email', 254);
  if (f.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email)) throw new AppError('INVALID_EMAIL', 'Enter a valid email address.', 400, 'email');
  if (b?.msmeStatus !== undefined) {
    if (b.msmeStatus !== null && !['micro', 'small', 'medium'].includes(b.msmeStatus)) throw bad('msmeStatus', 'msmeStatus must be micro, small or medium.');
    f.msmeStatus = b.msmeStatus;
  }
  const udyam = optStr(b, 'msmeNo', 30);
  if (udyam) { if (!UDYAM.test(udyam.toUpperCase())) throw bad('msmeNo', 'Udyam number looks like UDYAM-MH-01-1234567.'); f.msmeNo = udyam.toUpperCase(); }
  else if (udyam === null) f.msmeNo = null;
  if (b?.msmeRegisteredOn !== undefined) f.msmeRegisteredOn = b.msmeRegisteredOn === null ? null : isoDate(b.msmeRegisteredOn, 'msmeRegisteredOn');
  if (b?.creditDays !== undefined) {
    if (b.creditDays !== null && (!Number.isInteger(b.creditDays) || b.creditDays < 0 || b.creditDays > 3650)) throw bad('creditDays', 'Credit days must be a whole number from 0 to 3650.');
    f.creditDays = b.creditDays;
  }
  if (b?.creditLimit !== undefined) {
    if (b.creditLimit === null || b.creditLimit === '') f.creditLimit = null;
    else {
      try { f.creditLimit = toMoneyString(parseMoney(b.creditLimit)); } catch (e) {
        if (e instanceof MoneyError) throw bad('creditLimit', 'Enter the credit limit as an amount, like 50000.00.');
        throw e;
      }
      if (f.creditLimit.startsWith('-')) throw bad('creditLimit', "A credit limit can't be negative.");
    }
  }
  for (const k of ['blocked', 'active'] as const) {
    if (b?.[k] !== undefined) { if (typeof b[k] !== 'boolean') throw bad(k, `${k} must be true or false.`); f[k] = b[k]; }
  }
  if (b?.registrations !== undefined) {
    if (!Array.isArray(b.registrations) || b.registrations.length > 50) throw bad('registrations', 'registrations must be a list.');
    f.registrations = b.registrations.map((r: any, i: number) => {
      const field = `registrations[${i}].gstin`;
      const gstin = typeof r?.gstin === 'string' ? r.gstin.trim().toUpperCase() : '';
      if (!isValidGstin(gstin)) throw new AppError('INVALID_GSTIN', "This GSTIN isn't valid. Check it for typos.", 400, field);
      const regType = r?.regType ?? 'regular';
      if (!REG_TYPES.includes(regType)) throw bad(`registrations[${i}].regType`, `regType must be one of: ${REG_TYPES.join(', ')}.`);
      const validFrom = r?.validFrom == null ? null : isoDate(r.validFrom, `registrations[${i}].validFrom`);
      const validTo = r?.validTo == null ? null : isoDate(r.validTo, `registrations[${i}].validTo`);
      if (validFrom && validTo && validTo < validFrom) throw bad(`registrations[${i}].validTo`, 'Valid to is before valid from.');
      return { gstin, stateCode: gstin.slice(0, 2), regType, validFrom, validTo };
    });
    const seen = new Set<string>();
    for (const r of f.registrations!) {
      if (seen.has(r.gstin)) throw new AppError('DUPLICATE_GSTIN', `GSTIN ${r.gstin} is listed twice.`, 400, 'registrations');
      seen.add(r.gstin);
    }
  }
  if (b?.addresses !== undefined) {
    if (!Array.isArray(b.addresses) || b.addresses.length > 50) throw bad('addresses', 'addresses must be a list.');
    f.addresses = b.addresses.map((a: any, i: number) => {
      const kind = a?.kind ?? 'billing';
      if (kind !== 'billing' && kind !== 'shipping') throw bad(`addresses[${i}].kind`, 'kind must be billing or shipping.');
      const stateCode = a?.stateCode ?? null;
      if (stateCode !== null && !/^[0-9]{2}$/.test(stateCode)) throw bad(`addresses[${i}].stateCode`, 'Enter a two-digit state code.');
      const pincode = a?.pincode ?? null;
      if (pincode !== null && !/^[1-9][0-9]{5}$/.test(pincode)) throw bad(`addresses[${i}].pincode`, 'A PIN code has six digits.');
      return { kind, label: optStr(a, 'label', 60) ?? null, address: str(a, 'address', 500), stateCode, pincode, isDefault: a?.isDefault === true };
    });
    for (const kind of ['billing', 'shipping'] as const) {
      const of = f.addresses!.filter((a) => a.kind === kind);
      if (of.filter((a) => a.isDefault).length > 1) throw bad('addresses', `Only one ${kind} address can be the default.`);
      if (of.length && !of.some((a) => a.isDefault)) of[0].isDefault = true;
    }
  }
  return f;
}

/** A regular GSTIN carries the PAN in characters 3 to 12; they must agree. */
function checkPanAgrees(pan: string | null | undefined, regs: RegInput[] | undefined) {
  if (!pan || !regs) return;
  const off = regs.find((r) => ['regular', 'composition', 'sez'].includes(r.regType) && r.gstin.slice(2, 12) !== pan);
  if (off) throw new AppError('PAN_GSTIN_MISMATCH', `GSTIN ${off.gstin} doesn't carry PAN ${pan}.`, 400, 'pan');
}

async function guard<T>(p: Promise<T>, onDup: (constraint: string) => AppError | undefined): Promise<T> {
  try { return await p; } catch (e: any) {
    if (e?.code === '23505') { const err = onDup(e.constraint); if (err) throw err; }
    throw e;
  }
}

export async function loadParty(tx: Transaction<DB>, companyId: string, id: string) {
  const p = await tx.selectFrom('parties').select([
    'id', 'name', 'kinds', 'pan', 'phone', 'email', 'msme_status as msmeStatus', 'msme_no as msmeNo',
    sql<string | null>`to_char(msme_registered_on, 'YYYY-MM-DD')`.as('msmeRegisteredOn'), 'credit_days as creditDays', 'credit_limit as creditLimit',
    'blocked', 'active', 'version',
  ]).where('id', '=', id).where('company_id', '=', companyId).executeTakeFirst();
  if (!p) return undefined;
  const registrations = await tx.selectFrom('party_registrations')
    .select(['id', 'gstin', 'state_code as stateCode', 'reg_type as regType',
      sql<string | null>`to_char(valid_from, 'YYYY-MM-DD')`.as('validFrom'), sql<string | null>`to_char(valid_to, 'YYYY-MM-DD')`.as('validTo')])
    .where('party_id', '=', id).orderBy('gstin').execute();
  const addresses = await tx.selectFrom('party_addresses')
    .select(['id', 'kind', 'label', 'address', 'state_code as stateCode', 'pincode', 'is_default as isDefault'])
    .where('party_id', '=', id).orderBy('kind').orderBy('is_default', 'desc').orderBy('id').execute();
  const ledgers = await tx.selectFrom('ledgers as l').innerJoin('groups as g', 'g.id', 'l.group_id')
    .select(['l.id', 'l.name', 'g.name as groupName', 'g.behaves_as as behavesAs'])
    .where('l.party_id', '=', id).orderBy('l.name').execute();
  return { ...p, registrations, addresses, ledgers };
}

@Controller('companies/:companyId')
export class PartiesController {
  constructor(@Inject(DB) private readonly db: Kysely<DB>) {}

  @Get('parties')
  list(@Ctx() ctx: RequestCtx, @Query('q') q: unknown, @Query('kind') kind: unknown, @Query('includeInactive') inactive: unknown) {
    if (kind !== undefined && !KINDS.includes(kind as PartyKind)) throw bad('kind', `kind must be one of: ${KINDS.join(', ')}.`);
    const text = typeof q === 'string' ? q.trim() : '';
    return withOrgTx(this.db, ctx.orgId, async (tx) => {
      let qb = tx.selectFrom('parties as p').select([
        'p.id', 'p.name', 'p.kinds', 'p.pan', 'p.phone', 'p.msme_status as msmeStatus', 'p.credit_days as creditDays',
        'p.credit_limit as creditLimit', 'p.blocked', 'p.active',
        sql<string[]>`coalesce((select array_agg(r.gstin order by r.gstin) from party_registrations r where r.party_id = p.id), '{}')`.as('gstins'),
      ]).where('p.company_id', '=', ctx.companyId!);
      if (inactive !== 'true') qb = qb.where('p.active', '=', true);
      if (kind) qb = qb.where(sql<boolean>`${kind}::text = any(p.kinds)`);
      if (text) {
        const like = '%' + text.replace(/[\\%_]/g, '\\$&') + '%';
        qb = qb.where(sql<boolean>`(p.name ilike ${like} or p.pan ilike ${like} or p.phone ilike ${like}
          or exists (select 1 from party_registrations r where r.party_id = p.id and r.gstin ilike ${like}))`);
      }
      return qb.orderBy('p.name').limit(500).execute();
    });
  }

  /** Possible duplicates of a party about to be created: same GSTIN, PAN or phone, or a similar name. */
  @Get('parties/duplicates')
  duplicates(@Ctx() ctx: RequestCtx, @Query() q: any) {
    return withOrgTx(this.db, ctx.orgId, (tx) => this.findDuplicates(tx, ctx.companyId!, {
      name: typeof q?.name === 'string' ? q.name.trim() : '',
      pan: typeof q?.pan === 'string' ? q.pan.trim().toUpperCase() : null,
      phone: typeof q?.phone === 'string' ? q.phone.trim() : null,
      gstins: typeof q?.gstin === 'string' ? [q.gstin.trim().toUpperCase()] : [],
    }));
  }

  private async findDuplicates(tx: Transaction<DB>, companyId: string, k: { name: string; pan: string | null | undefined; phone: string | null | undefined; gstins: string[] }, except?: string) {
    const digits = (k.phone ?? '').replace(/\D/g, '').slice(-10);
    const { rows } = await sql<{ id: string; name: string; reason: string }>`
      select p.id, p.name, case
        when exists (select 1 from party_registrations r where r.party_id = p.id and r.gstin = any(${k.gstins}::text[])) then 'gstin'
        when p.pan is not null and p.pan = ${k.pan ?? null} then 'pan'
        when ${digits.length >= 10} and right(regexp_replace(coalesce(p.phone, ''), '\\D', '', 'g'), 10) = ${digits} then 'phone'
        else 'name' end as reason
      from parties p
      where p.company_id = ${companyId} and p.id is distinct from ${except ?? null}::uuid and (
        exists (select 1 from party_registrations r where r.party_id = p.id and r.gstin = any(${k.gstins}::text[]))
        or (p.pan is not null and p.pan = ${k.pan ?? null})
        or (${digits.length >= 10} and right(regexp_replace(coalesce(p.phone, ''), '\\D', '', 'g'), 10) = ${digits})
        or (${k.name} <> '' and similarity(p.name, ${k.name}) > 0.6))
      order by p.name limit 10`.execute(tx);
    return rows;
  }

  @Get('parties/:id')
  get(@Ctx() ctx: RequestCtx, @Param('id') id: string) {
    if (!UUID.test(id)) throw notFound();
    return withOrgTx(this.db, ctx.orgId, async (tx) => (await loadParty(tx, ctx.companyId!, id)) ?? Promise.reject(notFound()));
  }

  @Post('parties') @Requires('masters.manage')
  create(@Ctx() ctx: RequestCtx, @Body() b: any) {
    const name = str(b, 'name');
    const f = partyFields(b);
    checkPanAgrees(f.pan, f.registrations);
    if (f.msmeNo && !f.msmeStatus) throw bad('msmeStatus', 'Choose micro, small or medium for the Udyam number.');
    if (b?.confirmDuplicate !== undefined && typeof b.confirmDuplicate !== 'boolean') throw bad('confirmDuplicate', 'confirmDuplicate must be true or false.');
    return withOrgTx(this.db, ctx.orgId, async (tx) => {
      // A GSTIN or name clash always stops; a shared PAN or phone stops until the user says it's a different party.
      const dups = await this.findDuplicates(tx, ctx.companyId!, { name, pan: f.pan, phone: f.phone, gstins: (f.registrations ?? []).map((r) => r.gstin) });
      const hard = dups.find((d) => d.reason === 'gstin');
      if (hard) throw new AppError('DUPLICATE_GSTIN', `${hard.name} already has this GSTIN.`, 409, 'registrations');
      const soft = dups.filter((d) => d.reason === 'pan' || d.reason === 'phone');
      if (soft.length && b?.confirmDuplicate !== true) {
        throw new AppError('POSSIBLE_DUPLICATE', `This may be ${soft[0].name}, which has the same ${soft[0].reason === 'pan' ? 'PAN' : 'phone number'}. Send confirmDuplicate to add it anyway.`, 409);
      }
      const { id } = await guard(tx.insertInto('parties').values({
        org_id: ctx.orgId, company_id: ctx.companyId!, name, kinds: f.kinds ?? [], pan: f.pan ?? null, phone: f.phone ?? null,
        email: f.email ?? null, msme_status: f.msmeStatus ?? null, msme_no: f.msmeNo ?? null,
        msme_registered_on: f.msmeRegisteredOn ?? null, credit_days: f.creditDays ?? null, credit_limit: f.creditLimit ?? null,
        blocked: f.blocked ?? false,
      }).returning('id').executeTakeFirstOrThrow(), (c) => c === 'parties_company_name' ? new AppError('DUPLICATE_NAME', `A party called ${name} already exists.`, 409, 'name') : undefined);
      await this.writeChildren(tx, ctx, id, f);
      const after = (await loadParty(tx, ctx.companyId!, id))!;
      await recordEdit(tx, ctx, { companyId: ctx.companyId!, entity: 'party', entityId: id, action: 'create', after });
      return after;
    });
  }

  @Patch('parties/:id') @Requires('masters.manage')
  patch(@Ctx() ctx: RequestCtx, @Param('id') id: string, @Body() b: any) {
    if (!UUID.test(id)) throw notFound();
    const name = b?.name === undefined ? undefined : str(b, 'name');
    const f = partyFields(b);
    if (!Number.isInteger(b?.version)) throw bad('version', 'Send the version you are editing.');
    return withOrgTx(this.db, ctx.orgId, async (tx) => {
      const locked = await tx.selectFrom('parties').select('version').where('id', '=', id)
        .where('company_id', '=', ctx.companyId!).forUpdate().executeTakeFirst();
      if (!locked) throw notFound();
      if (locked.version !== b.version) throw new AppError('STALE_VERSION', 'Someone else changed this party. Reload it and try again.', 409);
      const before = (await loadParty(tx, ctx.companyId!, id))!;
      checkPanAgrees(f.pan === undefined ? before.pan : f.pan, f.registrations ?? before.registrations as RegInput[]);
      if (f.registrations) {
        const taken = await tx.selectFrom('party_registrations as r').innerJoin('parties as p', 'p.id', 'r.party_id')
          .select(['p.name', 'r.gstin']).where('r.company_id', '=', ctx.companyId!).where('r.party_id', '<>', id)
          .where('r.gstin', 'in', f.registrations.length ? f.registrations.map((r) => r.gstin) : ['']).executeTakeFirst();
        if (taken) throw new AppError('DUPLICATE_GSTIN', `${taken.name} already has GSTIN ${taken.gstin}.`, 409, 'registrations');
      }
      const set: Record<string, unknown> = { version: before.version + 1 };
      if (name !== undefined) set.name = name;
      const cols: [keyof typeof f, string][] = [['kinds', 'kinds'], ['pan', 'pan'], ['phone', 'phone'], ['email', 'email'],
        ['msmeStatus', 'msme_status'], ['msmeNo', 'msme_no'], ['msmeRegisteredOn', 'msme_registered_on'],
        ['creditDays', 'credit_days'], ['creditLimit', 'credit_limit'], ['blocked', 'blocked'], ['active', 'active']];
      for (const [k, col] of cols) if (f[k] !== undefined) set[col] = f[k];
      const msmeNo = f.msmeNo === undefined ? before.msmeNo : f.msmeNo;
      const msmeStatus = f.msmeStatus === undefined ? before.msmeStatus : f.msmeStatus;
      if (msmeNo && !msmeStatus) throw bad('msmeStatus', 'Choose micro, small or medium for the Udyam number.');
      await guard(tx.updateTable('parties').set(set).where('id', '=', id).execute(),
        (c) => c === 'parties_company_name' ? new AppError('DUPLICATE_NAME', `A party called ${name} already exists.`, 409, 'name') : undefined);
      await this.writeChildren(tx, ctx, id, f);
      const after = (await loadParty(tx, ctx.companyId!, id))!;
      await recordEdit(tx, ctx, { companyId: ctx.companyId!, entity: 'party', entityId: id, action: 'alter', before, after });
      return after;
    });
  }

  /** A party with ledgers can't be deleted, only made inactive. */
  @Delete('parties/:id') @Requires('masters.manage')
  remove(@Ctx() ctx: RequestCtx, @Param('id') id: string) {
    if (!UUID.test(id)) throw notFound();
    return withOrgTx(this.db, ctx.orgId, async (tx) => {
      const before = await loadParty(tx, ctx.companyId!, id);
      if (!before) throw notFound();
      if (before.ledgers.length) throw new AppError('PARTY_IN_USE', 'This party has ledgers. Mark it inactive instead.', 409);
      await tx.deleteFrom('parties').where('id', '=', id).execute();
      await recordEdit(tx, ctx, { companyId: ctx.companyId!, entity: 'party', entityId: id, action: 'delete', before });
      return { id };
    });
  }

  /** Folds one party into another: ledgers, GSTINs and addresses move, then the merged party is deleted. */
  @Post('parties/:id/merge') @Requires('masters.manage')
  merge(@Ctx() ctx: RequestCtx, @Param('id') id: string, @Body() b: any) {
    if (!UUID.test(id)) throw notFound();
    const into = b?.intoId;
    if (typeof into !== 'string' || !UUID.test(into)) throw bad('intoId', 'Choose the party to merge into.');
    if (into === id) throw bad('intoId', "A party can't be merged into itself.");
    return withOrgTx(this.db, ctx.orgId, async (tx) => {
      const rows = await tx.selectFrom('parties').select('id').where('company_id', '=', ctx.companyId!)
        .where('id', 'in', [id, into]).orderBy('id').forUpdate().execute();
      if (rows.length !== 2) throw notFound();
      const from = (await loadParty(tx, ctx.companyId!, id))!;
      const target = (await loadParty(tx, ctx.companyId!, into))!;
      await tx.updateTable('ledgers').set({ party_id: into }).where('party_id', '=', id).execute();
      await tx.updateTable('party_registrations').set({ party_id: into }).where('party_id', '=', id).execute();
      await tx.updateTable('party_addresses').set({ party_id: into, is_default: false }).where('party_id', '=', id).execute();
      const kinds = [...new Set([...target.kinds, ...from.kinds])];
      await tx.updateTable('parties').set({
        kinds, pan: target.pan ?? from.pan, phone: target.phone ?? from.phone, email: target.email ?? from.email,
        version: target.version + 1,
      }).where('id', '=', into).execute();
      await tx.deleteFrom('parties').where('id', '=', id).execute();
      const after = (await loadParty(tx, ctx.companyId!, into))!;
      await recordEdit(tx, ctx, { companyId: ctx.companyId!, entity: 'party', entityId: id, action: 'delete', before: from, after: { mergedInto: into } });
      await recordEdit(tx, ctx, { companyId: ctx.companyId!, entity: 'party', entityId: into, action: 'alter', before: target, after });
      return after;
    });
  }

  private async writeChildren(tx: Transaction<DB>, ctx: RequestCtx, partyId: string, f: ReturnType<typeof partyFields>) {
    const base = { org_id: ctx.orgId, company_id: ctx.companyId!, party_id: partyId };
    if (f.registrations) {
      await tx.deleteFrom('party_registrations').where('party_id', '=', partyId).execute();
      if (f.registrations.length) {
        await guard(tx.insertInto('party_registrations').values(f.registrations.map((r) => ({
          ...base, gstin: r.gstin, state_code: r.stateCode, reg_type: r.regType, valid_from: r.validFrom, valid_to: r.validTo,
        }))).execute(), (c) => c === 'party_registrations_company_id_gstin_key' ? new AppError('DUPLICATE_GSTIN', 'Another party already has this GSTIN.', 409, 'registrations') : undefined);
      }
    }
    if (f.addresses) {
      await tx.deleteFrom('party_addresses').where('party_id', '=', partyId).execute();
      if (f.addresses.length) {
        await tx.insertInto('party_addresses').values(f.addresses.map((a) => ({
          ...base, kind: a.kind, label: a.label, address: a.address, state_code: a.stateCode, pincode: a.pincode, is_default: a.isDefault,
        }))).execute();
      }
    }
  }
}
