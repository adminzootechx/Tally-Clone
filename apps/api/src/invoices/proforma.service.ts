import { Inject, Injectable } from '@nestjs/common';
import { fyOf, taxBreakup } from '@bahi/shared';
import { Kysely, sql, Transaction } from 'kysely';
import { recordEdit } from '../audit/edit-log';
import type { RequestCtx } from '../auth/current';
import { PERMISSIONS } from '../auth/permissions';
import { AppError } from '../common/app-error';
import { isoDate, UUID } from '../common/validate';
import { DB } from '../db/database';
import { withOrgTx } from '../db/tx';
import { PostingService } from '../vouchers/posting.service';
import { breakupOf, InvoiceInput, InvoicesService, parseProformaInput, ProformaInput } from './invoices.service';

type Tx = Transaction<DB>;
type ProformaStatus = 'open' | 'converted' | 'cancelled';
const STATUSES: ProformaStatus[] = ['open', 'converted', 'cancelled'];
const ymd = (c: string) => sql<string>`to_char(${sql.ref(c)}, 'YYYY-MM-DD')`;
const bad = (m: string, f?: string) => new AppError('BAD_REQUEST', m, 400, f);

async function nextProformaNumber(tx: Tx, orgId: string, companyId: string, fy: string): Promise<string> {
  await sql`insert into proforma_number_seq (org_id, company_id, fy, next_no)
    values (${orgId}, ${companyId}, ${fy}, 1) on conflict do nothing`.execute(tx);
  const { rows } = await sql<{ n: number }>`update proforma_number_seq set next_no = next_no + 1
    where company_id = ${companyId} and fy = ${fy}
    returning next_no - 1 as n`.execute(tx);
  return `PF/${String(rows[0].n).padStart(4, '0')}`;
}

@Injectable()
export class ProformaService {
  constructor(
    @Inject(DB) private readonly db: Kysely<DB>,
    private readonly posting: PostingService,
    private readonly invoices: InvoicesService,
  ) {}

  /** Computes tax breakup and totals for a proforma invoice without posting or deducting stock. */
  preview(ctx: RequestCtx, body: unknown) {
    const a = parseProformaInput(body);
    return withOrgTx(this.db, ctx.orgId, async (tx) => {
      const p = await this.invoices.resolveInvoice(tx, ctx, a, { includeEntries: false, blockCredit: false });
      return {
        interState: p.interState,
        placeOfSupply: p.pos ?? null,
        taxBreakup: breakupOf(p.calc, a.lines, p.interState),
        ...p.calc,
        payable: p.payable,
        warnings: p.warnings,
      };
    });
  }

  async create(ctx: RequestCtx, body: unknown, key: string | undefined) {
    if (!key || !UUID.test(key)) throw new AppError('IDEMPOTENCY_KEY_REQUIRED', 'Missing Idempotency-Key header.', 400);
    const a = parseProformaInput(body), companyId = ctx.companyId!;
    return withOrgTx(this.db, ctx.orgId, async (tx) => {
      const co = await this.posting.lockCompany(tx, ctx);
      const seen = await tx.selectFrom('proforma_invoices').select('id')
        .where('company_id', '=', companyId).where('idempotency_key', '=', key).executeTakeFirst();
      if (seen) return { created: false, proforma: await this.render(tx, ctx, seen.id) };

      const p = await this.invoices.resolveInvoice(tx, ctx, a, { includeEntries: false, blockCredit: false });
      const fy = fyOf(a.date, co.fyStartMonth).label;
      const number = await nextProformaNumber(tx, ctx.orgId, companyId, fy);
      const t = p.calc.totals;
      const print = await this.invoices.buildPrintDetails(tx, ctx, a.gstRegistrationId, p.party);

      const { id } = await tx.insertInto('proforma_invoices').values({
        org_id: ctx.orgId,
        company_id: companyId,
        number,
        fy,
        date: a.date,
        valid_until: a.validUntil ?? null,
        due_date: a.dueDate ?? null,
        status: 'open',
        party_ledger_id: a.partyLedgerId,
        gst_registration_id: a.gstRegistrationId ?? null,
        supplier_state: p.supplierState,
        place_of_supply: p.pos ?? null,
        inter_state: p.interState,
        reverse_charge: a.reverseCharge,
        supply_type: a.supplyType,
        party_gstin: p.party.gstin,
        round_to_rupee: a.roundToRupee,
        narration: a.narration ?? null,
        taxable: t.taxable,
        cgst: t.cgst,
        sgst: t.sgst,
        igst: t.igst,
        cess: t.cess,
        round_off: t.roundOff,
        total: t.grandTotal,
        print_details: JSON.stringify(print),
        entered: JSON.stringify(a),
        idempotency_key: key,
        created_by_user_id: ctx.userId,
      }).returning('id').executeTakeFirstOrThrow();

      await this.insertLines(tx, ctx, id, a, p);
      const after = await this.render(tx, ctx, id);
      await recordEdit(tx, ctx, { companyId, entity: 'proforma_invoice', entityId: id, action: 'create', after });
      return { created: true, proforma: { ...after, warnings: p.warnings } };
    });
  }

  async alter(ctx: RequestCtx, id: string, body: unknown, ifMatch: string | undefined) {
    if (!UUID.test(id)) throw new AppError('NOT_FOUND', 'Not found.', 404);
    const version = Number(ifMatch);
    if (!ifMatch || !Number.isInteger(version)) throw new AppError('IF_MATCH_REQUIRED', 'Missing If-Match header.', 400);
    const a = parseProformaInput(body);
    const companyId = ctx.companyId!;
    const perms = PERMISSIONS[ctx.role!] as string[];

    return withOrgTx(this.db, ctx.orgId, async (tx) => {
      const co = await this.posting.lockCompany(tx, ctx);
      const old = await tx.selectFrom('proforma_invoices')
        .select(['id', 'fy', 'status', 'version', 'created_by_user_id'])
        .where('id', '=', id).where('company_id', '=', companyId).forUpdate().executeTakeFirst();
      if (!old) throw new AppError('NOT_FOUND', 'Not found.', 404);
      if (!perms.includes('voucher.alter_any') && old.created_by_user_id !== ctx.userId) {
        throw new AppError('FORBIDDEN', "You don't have access to do this.", 403);
      }
      if (old.status === 'converted') throw new AppError('PROFORMA_ALREADY_CONVERTED', "A converted proforma invoice can't be edited.", 409);
      if (old.status === 'cancelled') throw new AppError('PROFORMA_CANCELLED', "A cancelled proforma invoice can't be edited.", 409);
      if (old.version !== version) throw new AppError('VERSION_CONFLICT', 'Someone else changed this proforma invoice. Reload to see their version.', 409);

      const fy = fyOf(a.date, co.fyStartMonth).label;
      if (fy !== old.fy) {
        throw new AppError('FY_CHANGE', 'Move this proforma invoice within its financial year, or cancel it and enter a new one.', 400, 'date');
      }

      const before = await this.render(tx, ctx, id);
      const p = await this.invoices.resolveInvoice(tx, ctx, a, { includeEntries: false, blockCredit: false });
      const t = p.calc.totals;
      const print = await this.invoices.buildPrintDetails(tx, ctx, a.gstRegistrationId, p.party);

      await tx.updateTable('proforma_invoices').set({
        date: a.date,
        valid_until: a.validUntil ?? null,
        due_date: a.dueDate ?? null,
        party_ledger_id: a.partyLedgerId,
        gst_registration_id: a.gstRegistrationId ?? null,
        supplier_state: p.supplierState,
        place_of_supply: p.pos ?? null,
        inter_state: p.interState,
        reverse_charge: a.reverseCharge,
        supply_type: a.supplyType,
        party_gstin: p.party.gstin,
        round_to_rupee: a.roundToRupee,
        narration: a.narration ?? null,
        taxable: t.taxable,
        cgst: t.cgst,
        sgst: t.sgst,
        igst: t.igst,
        cess: t.cess,
        round_off: t.roundOff,
        total: t.grandTotal,
        print_details: JSON.stringify(print),
        entered: JSON.stringify(a),
        version: sql`version + 1`,
        updated_at: sql`now()`,
      }).where('id', '=', id).execute();

      await tx.deleteFrom('proforma_invoice_lines').where('proforma_id', '=', id).execute();
      await this.insertLines(tx, ctx, id, a, p);

      const after = await this.render(tx, ctx, id);
      await recordEdit(tx, ctx, { companyId, entity: 'proforma_invoice', entityId: id, action: 'alter', before, after });
      return { ...after, warnings: p.warnings };
    });
  }

  cancel(ctx: RequestCtx, id: string) {
    if (!UUID.test(id)) throw new AppError('NOT_FOUND', 'Not found.', 404);
    return withOrgTx(this.db, ctx.orgId, async (tx) => {
      await this.posting.lockCompany(tx, ctx);
      const old = await tx.selectFrom('proforma_invoices').select(['id', 'status'])
        .where('id', '=', id).where('company_id', '=', ctx.companyId!).forUpdate().executeTakeFirst();
      if (!old) throw new AppError('NOT_FOUND', 'Not found.', 404);
      if (old.status === 'converted') throw new AppError('PROFORMA_ALREADY_CONVERTED', "A converted proforma invoice can't be cancelled.", 409);
      if (old.status === 'cancelled') throw new AppError('PROFORMA_CANCELLED', 'This proforma invoice is already cancelled.', 409);

      const before = await this.render(tx, ctx, id);
      await tx.updateTable('proforma_invoices')
        .set({ status: 'cancelled', version: sql`version + 1`, updated_at: sql`now()` })
        .where('id', '=', id).execute();
      const after = await this.render(tx, ctx, id);
      await recordEdit(tx, ctx, { companyId: ctx.companyId!, entity: 'proforma_invoice', entityId: id, action: 'cancel', before, after });
      return after;
    });
  }

  /** Converts an open proforma invoice into a posted sales invoice inside a single atomic transaction. */
  async convert(ctx: RequestCtx, id: string, body: any, key: string | undefined) {
    if (!UUID.test(id)) throw new AppError('NOT_FOUND', 'Not found.', 404);
    if (!key || !UUID.test(key)) throw new AppError('IDEMPOTENCY_KEY_REQUIRED', 'Missing Idempotency-Key header.', 400);
    const dateOverride = body?.date ? isoDate(body.date, 'date') : undefined;
    const dueOverride = body?.dueDate === null ? null : body?.dueDate ? isoDate(body.dueDate, 'dueDate') : undefined;
    const narrationOverride = body?.narration === null ? null : typeof body?.narration === 'string' ? body.narration.trim() || null : undefined;
    if (body?.narration !== undefined && body?.narration !== null && typeof body.narration !== 'string') {
      throw bad('narration must be text.', 'narration');
    }
    if (typeof narrationOverride === 'string' && narrationOverride.length > 1000) {
      throw bad('narration must be text up to 1000 characters.', 'narration');
    }

    return withOrgTx(this.db, ctx.orgId, async (tx) => {
      const co = await this.posting.lockCompany(tx, ctx);
      const seen = await tx.selectFrom('vouchers').select('id').where('company_id', '=', ctx.companyId!).where('idempotency_key', '=', key).executeTakeFirst();
      if (seen) return this.invoices.createInTx(tx, ctx, co, {} as InvoiceInput, key);

      const pf = await tx.selectFrom('proforma_invoices')
        .select(['id', 'number', 'status', 'entered', ymd('date').as('date'), ymd('due_date').as('dueDate'), 'narration'])
        .where('id', '=', id).where('company_id', '=', ctx.companyId!).forUpdate().executeTakeFirst();
      if (!pf) throw new AppError('NOT_FOUND', 'Not found.', 404);
      if (pf.status === 'converted') throw new AppError('PROFORMA_ALREADY_CONVERTED', `${pf.number} has already been converted to an invoice.`, 409);
      if (pf.status === 'cancelled') throw new AppError('PROFORMA_CANCELLED', `${pf.number} is cancelled and can't be converted.`, 409);

      const entered = pf.entered as ProformaInput;
      const salesInput: InvoiceInput = {
        kind: 'sales',
        date: dateOverride ?? pf.date,
        partyLedgerId: entered.partyLedgerId,
        gstRegistrationId: entered.gstRegistrationId,
        placeOfSupply: entered.placeOfSupply,
        reverseCharge: entered.reverseCharge,
        roundToRupee: entered.roundToRupee,
        supplyType: entered.supplyType,
        dueDate: dueOverride === null ? undefined : dueOverride ?? pf.dueDate ?? undefined,
        narration: narrationOverride === null ? undefined : narrationOverride ?? pf.narration ?? undefined,
        lines: entered.lines,
        proformaInvoiceId: pf.id,
      };
      return this.invoices.createInTx(tx, ctx, co, salesInput, key);
    });
  }

  get(ctx: RequestCtx, id: string) {
    if (!UUID.test(id)) throw new AppError('NOT_FOUND', 'Not found.', 404);
    return withOrgTx(this.db, ctx.orgId, (tx) => this.render(tx, ctx, id));
  }

  async list(ctx: RequestCtx, q: Record<string, string | undefined>) {
    const status = q.status as ProformaStatus | undefined;
    if (status && !STATUSES.includes(status)) throw bad('Unknown status.', 'status');
    const limit = Math.min(Math.max(parseInt(q.limit ?? '200', 10) || 200, 1), 200);
    let cur: [string, string, string] | null = null;
    if (q.cursor) {
      try {
        const c = JSON.parse(Buffer.from(q.cursor, 'base64url').toString());
        if (!/^\d{4}-\d{2}-\d{2}$/.test(c[0]) || isNaN(Date.parse(c[1])) || !UUID.test(c[2])) throw 0;
        cur = [c[0], c[1], c[2]];
      } catch { throw new AppError('BAD_CURSOR', 'Invalid cursor.', 400, 'cursor'); }
    }
    const rows = await withOrgTx(this.db, ctx.orgId, (tx) => tx.selectFrom('proforma_invoices as p')
      .innerJoin('ledgers as l', 'l.id', 'p.party_ledger_id')
      .leftJoin('vouchers as v', 'v.id', 'p.converted_voucher_id')
      .select([
        'p.id', 'p.number', 'p.status', ymd('p.date').as('date'), ymd('p.valid_until').as('validUntil'),
        sql<string>`coalesce(p.print_details->'party'->>'name', l.name)`.as('party'),
        'p.taxable', sql<string>`(p.cgst + p.sgst + p.igst + p.cess)::text`.as('tax'), 'p.total',
        'p.converted_voucher_id as convertedVoucherId', 'v.number as convertedNumber', 'v.status as convertedStatus',
        sql<string>`p.created_at::text`.as('createdAt'),
      ])
      .where('p.company_id', '=', ctx.companyId!)
      .$if(!!status, (x) => x.where('p.status', '=', status!))
      .$if(!!cur, (x) => x.where(sql<boolean>`(p.date, p.created_at, p.id) < (${cur![0]}::date, ${cur![1]}::timestamptz, ${cur![2]}::uuid)`))
      .orderBy('p.date', 'desc').orderBy('p.created_at', 'desc').orderBy('p.id', 'desc').limit(limit + 1).execute());
    const page = rows.slice(0, limit), last = page[page.length - 1];
    const nextCursor = rows.length > limit ? Buffer.from(JSON.stringify([last.date, last.createdAt, last.id])).toString('base64url') : null;
    return { data: page.map(({ createdAt, ...r }) => r), meta: { nextCursor } };
  }

  private async insertLines(tx: Tx, ctx: RequestCtx, proformaId: string, a: ProformaInput, p: Awaited<ReturnType<InvoicesService['resolveInvoice']>>) {
    await tx.insertInto('proforma_invoice_lines').values(a.lines.map((l, i) => {
      const c = p.calc.lines[i], it = l.itemId ? p.items.get(l.itemId)! : undefined;
      return {
        org_id: ctx.orgId,
        company_id: ctx.companyId!,
        proforma_id: proformaId,
        line_no: i + 1,
        item_id: l.itemId ?? null,
        ledger_id: l.ledgerId,
        description: l.description ?? it?.name ?? null,
        hsn: l.hsn ?? it?.hsn ?? null,
        qty: l.qty ?? null,
        unit: l.unit ?? it?.unit ?? null,
        rate: l.rate ?? null,
        gross: c.gross,
        discount: c.discount,
        taxable: c.taxable,
        gst_rate: l.gstRate,
        cess_rate: l.cessRate ?? '0',
        cgst: c.cgst,
        sgst: c.sgst,
        igst: c.igst,
        cess: c.cess,
      };
    })).execute();
  }

  private async render(tx: Tx, ctx: RequestCtx, id: string) {
    const p = await tx.selectFrom('proforma_invoices as p')
      .innerJoin('ledgers as l', 'l.id', 'p.party_ledger_id')
      .select([
        'p.id', 'p.number', 'p.fy', 'p.status', 'p.version', 'p.narration',
        'p.party_ledger_id as partyLedgerId', 'l.name as party', 'p.party_gstin as partyGstin',
        'p.gst_registration_id as gstRegistrationId', 'p.place_of_supply as placeOfSupply',
        'p.inter_state as interState', 'p.reverse_charge as reverseCharge', 'p.supply_type as supplyType',
        'p.round_to_rupee as roundToRupee', ymd('p.date').as('date'), ymd('p.valid_until').as('validUntil'), ymd('p.due_date').as('dueDate'),
        'p.taxable', 'p.cgst', 'p.sgst', 'p.igst', 'p.cess', 'p.round_off as roundOff', 'p.total',
        'p.print_details as print', 'p.entered', 'p.converted_voucher_id as convertedVoucherId',
        sql<{ id: string; number: string; date: string; status: string } | null>`(
          select json_build_object('id', v.id, 'number', v.number, 'date', to_char(v.date, 'YYYY-MM-DD'), 'status', v.status)
          from vouchers v where v.id = p.converted_voucher_id
        )`.as('convertedVoucher'),
      ])
      .where('p.id', '=', id).where('p.company_id', '=', ctx.companyId!).executeTakeFirst();
    if (!p) throw new AppError('NOT_FOUND', 'Not found.', 404);
    const lines = await tx.selectFrom('proforma_invoice_lines as x')
      .select([
        'x.item_id as itemId', 'x.ledger_id as ledgerId', 'x.description', 'x.hsn',
        'x.qty', 'x.unit', 'x.rate', 'x.gross', 'x.discount', 'x.taxable',
        'x.gst_rate as gstRate', 'x.cess_rate as cessRate', 'x.cgst', 'x.sgst', 'x.igst', 'x.cess',
      ])
      .where('x.proforma_id', '=', id).orderBy('x.line_no').execute();
    return {
      ...p,
      type: 'proforma' as const,
      party: p.print?.party.name ?? p.party,
      taxBreakup: taxBreakup(lines, p.interState),
      lines,
    };
  }
}
