import { Body, Controller, Get, Headers, HttpCode, Inject, Param, Patch, Post, Query } from '@nestjs/common';
import { GstDoc, gstr1, gstr3b, gstSetOff, Heads, parseMoney, SetOff, STATES, toMoneyString } from '@bahi/shared';
import type Decimal from 'decimal.js';
import { Kysely, sql, Transaction } from 'kysely';
import { recordEdit } from '../audit/edit-log';
import { Ctx, Requires, RequestCtx } from '../auth/current';
import { AppError } from '../common/app-error';
import { isoDate, isUnique, optStr, str, UUID } from '../common/validate';
import { DB } from '../db/database';
import { withOrgTx } from '../db/tx';
import { isValidGstin } from '../masters/gstin';
import { ledgerBalances } from '../reports/balances';
import { PostingService } from '../vouchers/posting.service';


type Tx = Transaction<DB>;
const HEADS = ['igst', 'cgst', 'sgst', 'cess'] as const;
type Head = (typeof HEADS)[number];
const LABEL = { igst: 'IGST', cgst: 'CGST', sgst: 'SGST/UTGST', cess: 'Cess' };
const KIND = { output: 'Output', input: 'Input', rcm: 'RCM Payable' } as const;
const ZERO = () => parseMoney('0.00');

const regId = (v: unknown) => {
  if (typeof v !== 'string' || !UUID.test(v)) throw new AppError('BAD_REQUEST', 'Choose a GST registration.', 400, 'gstRegistrationId');
  return v;
};

/** Output tax owed and input credit held in the ledgers of one registration at a date (side-positive). */
async function balances(tx: Tx, companyId: string, registrationId: string, asOf: string) {
  const tl = await tx.selectFrom('gst_tax_ledgers').select(['kind', 'head', 'ledger_id']).where('company_id', '=', companyId)
    .where('gst_registration_id', '=', registrationId).execute();
  if (!tl.length) throw new AppError('NOT_FOUND', 'Not found.', 404);
  const bal = await ledgerBalances(tx, companyId, { to: asOf });
  const of = (kind: string, sign: 1 | -1) => Object.fromEntries(tl.filter((x) => x.kind === kind)
    .map((x) => [x.head, (bal.get(x.ledger_id) ?? ZERO()).times(sign)])) as Record<Head, Decimal>;
  return { ledgers: tl, output: of('output', -1), input: of('input', 1), rcm: of('rcm', -1) };
}
const text = (o: Record<Head, Decimal>): Heads => Object.fromEntries(HEADS.map((h) => [h, toMoneyString(o[h])])) as unknown as Heads;
/** A head can stand on the wrong side (credit notes above sales); it then neither owes nor gives credit this time. */
const floor = (o: Record<Head, Decimal>): Heads => Object.fromEntries(HEADS.map((h) => [h, toMoneyString(o[h].lt(0) ? ZERO() : o[h])])) as unknown as Heads;

@Controller('companies/:companyId')
export class GstController {
  constructor(@Inject(DB) private readonly db: Kysely<DB>, private readonly posting: PostingService) {}

  @Get('gst-registrations')
  list(@Ctx() ctx: RequestCtx) {
    return withOrgTx(this.db, ctx.orgId, (tx) => tx.selectFrom('gst_registrations')
      .select(['id', 'gstin', 'state_code as stateCode', 'state_name as stateName', 'label', 'address', 'lut_ref as lutRef', 'active'])
      .where('company_id', '=', ctx.companyId!).orderBy('gstin').execute());
  }

  /** What this place of business prints on its invoices: its address and its LUT or bond number. */
  @Patch('gst-registrations/:id') @Requires('company.manage')
  change(@Ctx() ctx: RequestCtx, @Param('id') id: string, @Body() b: any) {
    const address = optStr(b, 'address', 500), lut_ref = optStr(b, 'lutRef', 60);
    const missing = () => new AppError('NOT_FOUND', 'Not found.', 404);
    if (!UUID.test(id)) throw missing();
    return withOrgTx(this.db, ctx.orgId, async (tx) => {
      const find = () => tx.selectFrom('gst_registrations').select(['id', 'gstin', 'state_code as stateCode', 'state_name as stateName', 'label', 'address', 'lut_ref as lutRef'])
        .where('id', '=', id).where('company_id', '=', ctx.companyId!).executeTakeFirst();
      const before = await find();
      if (!before) throw missing();
      if (address === undefined && lut_ref === undefined) return before;
      await tx.updateTable('gst_registrations').set({ address, lut_ref }).where('id', '=', id).execute();
      const after = (await find())!;
      await recordEdit(tx, ctx, { companyId: ctx.companyId!, entity: 'gst_registration', entityId: id, action: 'alter', before, after });
      return after;
    });
  }

  /** Adds a GSTIN with its own tax ledgers; from the second one on it also gets its own invoice series. */
  @Post('gst-registrations') @Requires('company.manage') @HttpCode(201)
  add(@Ctx() ctx: RequestCtx, @Body() b: any) {
    const gstin = str(b, 'gstin', 50).toUpperCase();
    if (!isValidGstin(gstin)) {
      throw new AppError('INVALID_GSTIN', gstin.length !== 15 ? `GSTIN has 15 characters; this has ${gstin.length}.` : "This GSTIN isn't valid. Check it for typos.", 400, 'gstin');
    }
    const state = gstin.slice(0, 2), name = STATES[state];
    if (!name) throw new AppError('INVALID_GSTIN', "This GSTIN doesn't start with a state code.", 400, 'gstin');
    const label = b?.label ? str(b, 'label', 40) : null;
    const companyId = ctx.companyId!;
    return withOrgTx(this.db, ctx.orgId, async (tx) => {
      await this.posting.lockCompany(tx, ctx);
      const before = await tx.selectFrom('gst_registrations').select('id').where('company_id', '=', companyId).execute();
      const row = await tx.insertInto('gst_registrations').values({
        org_id: ctx.orgId, company_id: companyId, gstin, state_code: state, state_name: name, reg_type: 'regular', label,
      }).returning(['id', 'gstin', 'state_code as stateCode', 'state_name as stateName', 'label']).executeTakeFirstOrThrow();
      // The first GSTIN takes over the unregistered default branch; each later one gets a branch of its own.
      const open = await tx.selectFrom('branches').select('id').where('company_id', '=', companyId)
        .where('is_default', '=', true).where('gst_registration_id', 'is', null).executeTakeFirst();
      if (open) {
        await tx.updateTable('branches').set({ gst_registration_id: row.id, state_code: state }).where('id', '=', open.id).execute();
      } else {
        const taken = await tx.selectFrom('branches').select('id').where('company_id', '=', companyId)
          .where(sql<boolean>`lower(name) = lower(${label ?? name})`).executeTakeFirst();
        await tx.insertInto('branches').values({
          org_id: ctx.orgId, company_id: companyId, gst_registration_id: row.id, state_code: state,
          name: taken ? `${label ?? name} ${gstin}` : label ?? name,
        }).execute();
      }
      const sys = (b: 'duties_taxes' | 'stock', nature: 'asset' | 'liability') => tx.selectFrom('groups').select(['id', 'parent_id'])
        .where('company_id', '=', companyId).where('behaves_as', '=', b).where('nature', '=', nature).where('is_system', '=', true).executeTakeFirst();
      const owed = (await sys('duties_taxes', 'liability'))!;
      // Unused credit is money the government owes us, so it stands with current assets instead of shrinking liabilities.
      const credit = (await sys('duties_taxes', 'asset')) ?? await tx.insertInto('groups').values({
        org_id: ctx.orgId, company_id: companyId, name: 'GST Input Credit', parent_id: (await sys('stock', 'asset'))!.parent_id,
        nature: 'asset', behaves_as: 'duties_taxes', is_system: true,
      }).returning('id').executeTakeFirstOrThrow();
      for (const kind of ['output', 'input', 'rcm'] as const) {
        for (const head of HEADS) {
          const { id } = await tx.insertInto('ledgers').values({
            org_id: ctx.orgId, company_id: companyId, group_id: kind === 'input' ? credit.id : owed.id, name: `${KIND[kind]} ${LABEL[head]} ${gstin}`,
          }).returning('id').executeTakeFirstOrThrow();
          await tx.insertInto('gst_tax_ledgers').values({ org_id: ctx.orgId, company_id: companyId, gst_registration_id: row.id, kind, head, ledger_id: id }).execute();
        }
      }
      if (before.length) {
        const n = before.length + 1;
        await tx.insertInto('voucher_types').values(([['sales', 'Sales', 'SL'], ['credit_note', 'Credit Note', 'CN'], ['debit_note', 'Debit Note', 'DN'], ['purchase', 'Purchase', 'PU']] as const)
          .map(([base, nm, p]) => ({
            org_id: ctx.orgId, company_id: companyId, base_type: base, name: `${nm} ${label ?? `${name} ${n}`}`, prefix: `${p}${n}`, numbering: 'auto' as const, gst_registration_id: row.id,
          }))).execute();
      }
      await recordEdit(tx, ctx, { companyId, entity: 'gst_registration', entityId: row.id, action: 'create', after: row });
      return row;
    }).catch((e) => {
      if (isUnique(e) && String(e.constraint).includes('gstin')) throw new AppError('DUPLICATE_GSTIN', 'This GSTIN is already registered.', 409, 'gstin');
      throw e;
    });
  }

  /** Figures for GSTR-1 and GSTR-3B from invoices of the period, beside what the ledgers hold. */
  @Get('reports/gst') @Requires('report.view')
  report(@Ctx() ctx: RequestCtx, @Query('from') from?: string, @Query('to') to?: string, @Query('gstRegistrationId') reg?: string) {
    const f = isoDate(from, 'from'), t = isoDate(to, 'to'), id = regId(reg), companyId = ctx.companyId!;
    return withOrgTx(this.db, ctx.orgId, async (tx) => {
      const b = await balances(tx, companyId, id, t);
      // Notes carry the opposite sign, so every figure below is net.
      const { rows: sec } = await sql<any>`
        select case when i.kind in ('sales', 'credit_note') then (case when i.reverse_charge then 'outwardReverseCharge' else 'outward' end)
                    when i.reverse_charge then 'inwardReverseCharge' else 'inward' end as section,
               sum(s.k * l.taxable)::text as taxable, sum(s.k * l.igst)::text as igst, sum(s.k * l.cgst)::text as cgst,
               sum(s.k * l.sgst)::text as sgst, sum(s.k * l.cess)::text as cess,
               sum(case when l.itc_eligible then s.k * (l.igst + l.cgst + l.sgst + l.cess) else 0 end)::text as "eligibleTax"
        from invoice_lines l join invoices i on i.voucher_id = l.voucher_id join vouchers v on v.id = l.voucher_id
          cross join lateral (select case when i.kind in ('credit_note', 'debit_note') then -1 else 1 end as k) s
        where i.company_id = ${companyId} and i.gst_registration_id = ${id} and v.status = 'active' and v.date between ${f}::date and ${t}::date
        group by 1 order by 1`.execute(tx);
      const { rows: rates } = await sql<any>`
        select i.inter_state as "interState", l.gst_rate::float8::text as rate, sum(s.k * l.taxable)::text as taxable,
               sum(s.k * l.igst)::text as igst, sum(s.k * l.cgst)::text as cgst, sum(s.k * l.sgst)::text as sgst, sum(s.k * l.cess)::text as cess
        from invoice_lines l join invoices i on i.voucher_id = l.voucher_id join vouchers v on v.id = l.voucher_id
          cross join lateral (select case when i.kind = 'credit_note' then -1 else 1 end as k) s
        where i.company_id = ${companyId} and i.gst_registration_id = ${id} and i.kind in ('sales', 'credit_note') and v.status = 'active'
          and v.date between ${f}::date and ${t}::date group by 1, l.gst_rate order by 1, l.gst_rate`.execute(tx);
      const { rows: hsn } = await sql<any>`
        select coalesce(l.hsn, '') as hsn, coalesce(l.unit, '') as unit, l.gst_rate::float8::text as rate, sum(s.k * coalesce(l.qty, 0))::text as qty,
               sum(s.k * l.taxable)::text as taxable, sum(s.k * (l.igst + l.cgst + l.sgst + l.cess))::text as tax
        from invoice_lines l join invoices i on i.voucher_id = l.voucher_id join vouchers v on v.id = l.voucher_id
          cross join lateral (select case when i.kind = 'credit_note' then -1 else 1 end as k) s
        where i.company_id = ${companyId} and i.gst_registration_id = ${id} and i.kind in ('sales', 'credit_note') and v.status = 'active'
          and v.date between ${f}::date and ${t}::date group by 1, 2, l.gst_rate order by 1, 2, l.gst_rate`.execute(tx);
      const { rows: b2 } = await sql<any>`
        select (i.party_gstin is not null) as registered, count(*)::int as invoices, sum(s.k * i.taxable)::text as taxable
        from invoices i join vouchers v on v.id = i.voucher_id
          cross join lateral (select case when i.kind = 'credit_note' then -1 else 1 end as k) s
        where i.company_id = ${companyId} and i.gst_registration_id = ${id} and i.kind in ('sales', 'credit_note') and v.status = 'active'
          and v.date between ${f}::date and ${t}::date group by 1 order by 1 desc`.execute(tx);
      return {
        sections: sec, outwardByRate: rates, outwardByHsn: hsn, outwardByParty: b2,
        ledgers: { output: text(b.output), input: text(b.input), reverseChargePayable: text(b.rcm) },
        setOff: gstSetOff(floor(b.output), floor(b.input)),
      };
    });
  }

  /** GSTR-1 (sales and credit notes) for one GSTIN and month, as the portal's JSON plus a summary. */
  @Get('reports/gstr1') @Requires('report.view')
  r1(@Ctx() ctx: RequestCtx, @Query('month') month?: string, @Query('gstRegistrationId') reg?: string) {
    const id = regId(reg);
    return withOrgTx(this.db, ctx.orgId, async (tx) => { const x = await returnDocs(tx, ctx.companyId!, id, month); return gstr1(x.gstin, x.month, x.docs); });
  }

  /** GSTR-3B for one GSTIN and month. */
  @Get('reports/gstr3b') @Requires('report.view')
  r3b(@Ctx() ctx: RequestCtx, @Query('month') month?: string, @Query('gstRegistrationId') reg?: string) {
    const id = regId(reg);
    return withOrgTx(this.db, ctx.orgId, async (tx) => { const x = await returnDocs(tx, ctx.companyId!, id, month); return gstr3b(x.gstin, x.month, x.docs); });
  }

  /** Posts the month's credit set-off as a journal. Running it again finds nothing left to set off. */
  @Post('gst/set-off') @Requires('voucher.alter_any') @HttpCode(201)
  setOff(@Ctx() ctx: RequestCtx, @Body() b: any, @Headers('idempotency-key') key?: string) {
    if (!key || !UUID.test(key)) throw new AppError('IDEMPOTENCY_KEY_REQUIRED', 'Missing Idempotency-Key header.', 400);
    const date = isoDate(b?.date, 'date'), id = regId(b?.gstRegistrationId), companyId = ctx.companyId!;
    return withOrgTx(this.db, ctx.orgId, async (tx) => {
      const co = await this.posting.lockCompany(tx, ctx);
      const seen = await tx.selectFrom('vouchers').select(['id', 'number']).where('company_id', '=', companyId).where('idempotency_key', '=', key).executeTakeFirst();
      if (seen) return { voucherId: seen.id, number: seen.number };
      const bal = await balances(tx, companyId, id, date);
      const r: SetOff = gstSetOff(floor(bal.output), floor(bal.input));
      const led = (kind: string, head: string) => bal.ledgers.find((x) => x.kind === kind && x.head === head)!.ledger_id;
      const dr = new Map<Head, Decimal>(), cr = new Map<Head, Decimal>();
      for (const [credit, uses] of Object.entries(r.used) as [Head, Record<string, string>][]) {
        for (const [liab, v] of Object.entries(uses) as [Head, string][]) {
          cr.set(credit, (cr.get(credit) ?? ZERO()).plus(parseMoney(v)));
          dr.set(liab, (dr.get(liab) ?? ZERO()).plus(parseMoney(v)));
        }
      }
      const lines = [
        ...HEADS.map((h) => ({ ledgerId: led('output', h), signed: toMoneyString(dr.get(h) ?? ZERO()) })),
        ...HEADS.map((h) => ({ ledgerId: led('input', h), signed: toMoneyString((cr.get(h) ?? ZERO()).neg()) })),
      ];
      if (lines.every((l) => parseMoney(l.signed).isZero())) throw new AppError('NOTHING_TO_SET_OFF', 'There is no credit to set off on this date.', 400);
      const jv = await tx.selectFrom('voucher_types').select('id').where('company_id', '=', companyId).where('base_type', '=', 'journal')
        .where('numbering', '=', 'auto').orderBy('name').executeTakeFirstOrThrow();
      const v = await this.posting.postDraft(tx, ctx, co, {
        typeId: jv.id, date, narration: 'GST credit set off', gstRegistrationId: id, mode: 'accounting', idempotencyKey: key, lines: () => lines,
      });
      return { voucherId: v.id, number: v.number, ...r };
    });
  }
}

/** Every invoice and note of one GSTIN dated in the month, cancelled ones included (they count in documents issued). */
async function returnDocs(tx: Tx, companyId: string, registrationId: string, month: unknown) {
  if (typeof month !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new AppError('BAD_REQUEST', 'Choose a month.', 400, 'month');
  const from = month + '-01', to = new Date(Date.UTC(+month.slice(0, 4), +month.slice(5, 7), 0)).toISOString().slice(0, 10);
  const reg = await tx.selectFrom('gst_registrations').select('gstin').where('id', '=', registrationId).where('company_id', '=', companyId).executeTakeFirst();
  if (!reg) throw new AppError('NOT_FOUND', 'Not found.', 404);
  const { rows } = await sql<any>`
    select v.id, i.kind, v.voucher_type_id as series, v.number, to_char(v.date, 'YYYY-MM-DD') as date, v.status = 'cancelled' as cancelled,
      i.party_gstin as "partyGstin", coalesce(i.place_of_supply, '') as pos, i.inter_state as "interState", i.reverse_charge as "reverseCharge", i.supply_type as "supplyType", i.total::text as total,
      o.total::text as o_total, o.inter_state as o_inter, to_char(ov.date, 'YYYY-MM-DD') as o_date
    from invoices i join vouchers v on v.id = i.voucher_id left join invoices o on o.voucher_id = i.against_voucher_id left join vouchers ov on ov.id = o.voucher_id
    where i.company_id = ${companyId} and i.gst_registration_id = ${registrationId} and v.date between ${from}::date and ${to}::date`.execute(tx);
  const { rows: lines } = rows.length ? await sql<any>`
    select voucher_id, hsn, unit, qty::text as qty, gst_rate::text as rate, taxable::text as taxable, igst::text as igst, cgst::text as cgst,
      sgst::text as sgst, cess::text as cess, itc_eligible as "itcEligible"
    from invoice_lines where voucher_id = any(${rows.map((r) => r.id)}::uuid[]) order by voucher_id, line_no`.execute(tx) : { rows: [] as any[] };
  const by = new Map<string, any[]>();
  for (const { voucher_id, ...l } of lines) by.set(voucher_id, [...(by.get(voucher_id) ?? []), l]);
  const docs: GstDoc[] = rows.map(({ id, o_total, o_inter, o_date, ...r }) => ({ ...r, original: o_total ? { total: o_total, interState: o_inter, date: o_date } : null, lines: by.get(id) ?? [] }));
  return { gstin: reg.gstin.trim(), month, docs };
}
