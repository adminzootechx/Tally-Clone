import { checkLocation } from '../stock/inventory.service';
import { Inject, Injectable } from '@nestjs/common';
import {
  locationKey, pendingQuantity, CalcLineIn, computeInvoice, computeTds, formatINR, fyOf, InvoiceCalc, isExport, isSez, MoneyError, parseMoney, parseQty, standardGstRates, STATES, SUPPLY_TYPES, SupplyType, supplyRoute, taxBreakup, toMoneyString,
} from '@bahi/shared';
import type Decimal from 'decimal.js';
import { Kysely, sql, Transaction } from 'kysely';
import { recordEdit } from '../audit/edit-log';
import type { RequestCtx } from '../auth/current';
import { PERMISSIONS } from '../auth/permissions';
import { AppError } from '../common/app-error';
import { isoDate, UUID } from '../common/validate';
import { DB } from '../db/database';
import { ledgerBalance } from '../masters/ledgers.service';
import type { InvoiceKind, PrintDetails } from '../db/schema';
import { withOrgTx } from '../db/tx';
import { validateTradeInvoice } from '../trade/trade-links';
import { assertStock } from '../stock/stock.service';
import type { BillIn } from '../vouchers/dto';
import { Company as PostingCompany, PostingService } from '../vouchers/posting.service';
import { mapDbError } from '../vouchers/rules';

type Tx = Transaction<DB>;
const KINDS: InvoiceKind[] = ['sales', 'purchase', 'credit_note', 'debit_note'];
const HEADS = ['igst', 'cgst', 'sgst', 'cess'] as const;
const ZERO = () => parseMoney('0.00');
/** Invoice numbers restart every year, so a bill is known by its number and its year. */
const billName = (no: string, fy: string) => `${no} (${fy})`;
const bad = (m: string, f?: string) => new AppError('BAD_REQUEST', m, 400, f);
const ymd = (c: string) => sql<string>`to_char(${sql.ref(c)}, 'YYYY-MM-DD')`;

export type InvoiceLineIn = CalcLineIn & { warehouseId?: string; batchId?: string; tradeLineId?: string; itemId?: string; ledgerId: string; description?: string; hsn?: string; unit?: string; itcEligible: boolean };
export interface InvoiceInput {
  kind: InvoiceKind; date: string; partyLedgerId: string; gstRegistrationId?: string; placeOfSupply?: string; reverseCharge: boolean;
  roundToRupee: boolean; narration?: string; supplierInvoiceNo?: string; supplierInvoiceDate?: string; againstVoucherId?: string;
  dueDate?: string; supplyType: SupplyType; tdsRate?: string; tdsSection?: string; tdsCode?: string; replacesVoucherId?: string;
  proformaInvoiceId?: string; lines: InvoiceLineIn[];
}
export interface ProformaInput extends Omit<InvoiceInput, 'kind' | 'supplierInvoiceNo' | 'supplierInvoiceDate' | 'againstVoucherId' | 'tdsRate' | 'tdsSection' | 'tdsCode' | 'replacesVoucherId' | 'proformaInvoiceId'> {
  kind: 'sales';
  validUntil?: string;
}

const idOpt = (v: unknown, f: string, req = false) => {
  if (v === undefined || v === null || v === '') { if (req) throw bad('This is required.', f); return undefined; }
  if (typeof v !== 'string' || !UUID.test(v)) throw bad('Choose from the list.', f);
  return v;
};
const textOpt = (v: unknown, f: string, max: number) => {
  if (v === undefined || v === null || v === '') return undefined;
  if (typeof v !== 'string' || v.length > max) throw bad(`${f} must be text up to ${max} characters.`, f);
  return v.trim() || undefined;
};
const flagOpt = (v: unknown, f: string, d: boolean) => {
  if (v === undefined) return d;
  if (typeof v !== 'boolean') throw bad(`${f} must be true or false.`, f);
  return v;
};

function parseCommon(b: any, kind: InvoiceKind, outwardOnly: boolean) {
  const state = textOpt(b.placeOfSupply, 'placeOfSupply', 2);
  if (state && !(/^\d{2}$/.test(state) && +state >= 1 && +state <= 38)) throw new AppError('INVALID_STATE', 'Enter a valid GST state code (01 to 38).', 400, 'placeOfSupply');
  if (!Array.isArray(b.lines) || !b.lines.length || b.lines.length > 500) throw bad('Add between 1 and 500 lines.', 'lines');
  const supplyType: SupplyType = b.supplyType === undefined || b.supplyType === null || b.supplyType === '' ? 'regular' : b.supplyType;
  if (!SUPPLY_TYPES.includes(supplyType)) throw bad('Choose a type of supply from the list.', 'supplyType');
  if (supplyType !== 'regular' && kind !== 'sales' && kind !== 'credit_note') throw bad('Only sales and credit notes can be SEZ, export or deemed export.', 'supplyType');
  if (supplyType !== 'regular' && b.reverseCharge === true) throw bad("Reverse charge doesn't apply to SEZ, export or deemed export sales here.", 'reverseCharge');
  const date = isoDate(b.date, 'date');
  return {
    kind, date, partyLedgerId: idOpt(b.partyLedgerId, 'partyLedgerId', true)!,
    gstRegistrationId: idOpt(b.gstRegistrationId, 'gstRegistrationId'), placeOfSupply: state,
    reverseCharge: flagOpt(b.reverseCharge, 'reverseCharge', false),
    roundToRupee: flagOpt(b.roundToRupee, 'roundToRupee', outwardOnly ? true : false),
    narration: textOpt(b.narration, 'narration', 1000),
    dueDate: b.dueDate ? isoDate(b.dueDate, 'dueDate') : undefined,
    supplyType,
    lines: b.lines.map((l: any, i: number): InvoiceLineIn => {
      const f = `lines[${i}]`;
      if (!l || typeof l !== 'object') throw bad('Each line must be an object.', f);
      const s = (k: string) => (l[k] === undefined || l[k] === null || l[k] === '' ? undefined : l[k]);
      return {
        warehouseId: idOpt(l.warehouseId, `${f}.warehouseId`), batchId: idOpt(l.batchId, `${f}.batchId`), tradeLineId: idOpt(l.tradeLineId, `${f}.tradeLineId`), itemId: idOpt(l.itemId, `${f}.itemId`), ledgerId: idOpt(l.ledgerId, `${f}.ledgerId`, true)!,
        description: textOpt(l.description, `${f}.description`, 500), hsn: textOpt(l.hsn, `${f}.hsn`, 8), unit: textOpt(l.unit, `${f}.unit`, 12),
        qty: s('qty'), rate: s('rate'), amount: s('amount'), discountPct: s('discountPct'), discountAmount: s('discountAmount'),
        gstRate: l.gstRate ?? '0', cessRate: s('cessRate'), taxInclusive: flagOpt(l.taxInclusive, `${f}.taxInclusive`, false),
        itcEligible: outwardOnly ? true : flagOpt(l.itcEligible, `${f}.itcEligible`, true),
      };
    }),
  };
}

export function parseInvoiceInput(b: any): InvoiceInput {
  if (!b || typeof b !== 'object') throw bad('Send an invoice.');
  if (!KINDS.includes(b.type)) throw bad('type must be sales, purchase, credit_note or debit_note.', 'type');
  const common = parseCommon(b, b.type, false);
  const purchase = b.type === 'purchase';
  const tdsRate = purchase ? textOpt(b.tdsRate, 'tdsRate', 10) : undefined;
  const tdsRef = (k: 'tdsSection' | 'tdsCode', max: number) => {
    const v = purchase ? textOpt(b[k], k, max) : undefined;
    if (v && !/^[0-9A-Za-z()./-]+$/.test(v)) throw bad('Use letters, numbers, brackets, dots, slashes or hyphens, with no spaces.', k);
    if (v && !tdsRate) throw bad('Enter the TDS rate too.', 'tdsRate');
    return v;
  };
  const proformaInvoiceId = idOpt(b.proformaInvoiceId, 'proformaInvoiceId');
  if (proformaInvoiceId && b.type !== 'sales') throw bad('Only a sales invoice can be created from a proforma invoice.', 'proformaInvoiceId');
  return {
    ...common,
    supplierInvoiceNo: purchase ? textOpt(b.supplierInvoiceNo, 'supplierInvoiceNo', 50) : undefined,
    supplierInvoiceDate: purchase && b.supplierInvoiceDate ? isoDate(b.supplierInvoiceDate, 'supplierInvoiceDate') : undefined,
    againstVoucherId: idOpt(b.againstVoucherId, 'againstVoucherId'),
    tdsRate, tdsSection: tdsRef('tdsSection', 20), tdsCode: tdsRef('tdsCode', 10),
    replacesVoucherId: idOpt(b.replacesVoucherId, 'replacesVoucherId'),
    proformaInvoiceId,
  };
}

export function parseProformaInput(b: any): ProformaInput {
  if (!b || typeof b !== 'object') throw bad('Send a proforma invoice.');
  if (b.type !== undefined && b.type !== 'proforma' && b.type !== 'sales') {
    throw bad('type must be proforma.', 'type');
  }
  const common = parseCommon(b, 'sales', true);
  const validUntil = b.validUntil ? isoDate(b.validUntil, 'validUntil') : undefined;
  if (validUntil && validUntil < common.date) {
    throw bad("Valid until can't be earlier than the proforma invoice date.", 'validUntil');
  }
  return { ...common, kind: 'sales', validUntil };
}
const money = <T>(fn: () => T): T => {
  try { return fn(); } catch (e) {
    if (e instanceof MoneyError) throw new AppError('INVALID_AMOUNT', e.message, 400, e.field);
    throw e;
  }
};

@Injectable()
export class InvoicesService {
  constructor(@Inject(DB) private readonly db: Kysely<DB>, private readonly posting: PostingService) {
    posting.onCancel.push((tx, ctx, id) => this.checkCancel(tx, ctx, id));
  }

  /** The same checks and arithmetic as saving, without writing anything. */
  preview(ctx: RequestCtx, body: unknown) {
    const a = parseInvoiceInput(body);
    return withOrgTx(this.db, ctx.orgId, async (tx) => {
      const p = await this.resolveInvoice(tx, ctx, a);
      return { interState: p.interState, placeOfSupply: p.pos ?? null, taxBreakup: breakupOf(p.calc, a.lines, p.interState), ...p.calc, tds: p.tds, payable: p.payable, warnings: p.warnings, entries: await this.entryView(tx, p, a) };
    });
  }

  async create(ctx: RequestCtx, body: unknown, key: string | undefined) {
    if (!key || !UUID.test(key)) throw new AppError('IDEMPOTENCY_KEY_REQUIRED', 'Missing Idempotency-Key header.', 400);
    const a = parseInvoiceInput(body);
    try {
      return await withOrgTx(this.db, ctx.orgId, async (tx) => {
        const co = await this.posting.lockCompany(tx, ctx);
        return this.createInTx(tx, ctx, co, a, key);
      });
    } catch (e) {
      return mapDbError(e);
    }
  }

  /** Creates a real posted invoice inside the caller's transaction (call lockCompany first). */
  async createInTx(tx: Tx, ctx: RequestCtx, co: PostingCompany, a: InvoiceInput, key: string) {
    const companyId = ctx.companyId!;
    const seen = await tx.selectFrom('vouchers').select('id').where('company_id', '=', companyId).where('idempotency_key', '=', key).executeTakeFirst();
    if (seen) return { created: false, invoice: await this.render(tx, ctx, seen.id) };

    let proformaRow: { id: string; number: string; status: string } | undefined;
    if (a.proformaInvoiceId) {
      proformaRow = await tx.selectFrom('proforma_invoices').select(['id', 'number', 'status'])
        .where('id', '=', a.proformaInvoiceId).where('company_id', '=', companyId).forUpdate().executeTakeFirst();
      if (!proformaRow) throw new AppError('NOT_FOUND', 'Proforma invoice not found.', 404, 'proformaInvoiceId');
      if (proformaRow.status === 'converted') throw new AppError('PROFORMA_ALREADY_CONVERTED', `${proformaRow.number} has already been converted to an invoice.`, 409, 'proformaInvoiceId');
      if (proformaRow.status === 'cancelled') throw new AppError('PROFORMA_CANCELLED', `${proformaRow.number} is cancelled and can't be converted.`, 409, 'proformaInvoiceId');
    }

    // The old one goes first, so bills, stock, credit and duplicate checks all see the books without it.
    if (a.replacesVoucherId) await this.cancelReplaced(tx, ctx, co, a);
    const skipStock = await validateTradeInvoice(tx, ctx, a);
    const p = await this.resolveInvoice(tx, ctx, a);
    if (p.over?.blocks) throw new AppError('CREDIT_LIMIT_EXCEEDED', p.over.words, 409, 'partyLedgerId');
    const fy = fyOf(a.date, co.fyStartMonth).label;
    await this.checkDuplicate(tx, ctx, a, fy);
    const typeId = await this.typeFor(tx, ctx, a);
    const billRef = await this.refBill(tx, ctx, a, p.payable);
    const v = await this.posting.postDraft(tx, ctx, co, {
      typeId, date: a.date, narration: a.narration, partyLedgerId: a.partyLedgerId, gstRegistrationId: a.gstRegistrationId,
      placeOfSupply: p.pos, mode: 'invoice', idempotencyKey: key,
      lines: (number) => p.entries.map((e, i) => (i === 0 && p.party.billwise
        ? { ...e, bills: billRef ?? [{ kind: 'new_ref', billName: billName(a.supplierInvoiceNo ?? number, fy), dueDate: a.dueDate, amount: p.payable } as BillIn] } : e)),
    });
    const t = p.calc.totals;
    const print = await this.buildPrintDetails(tx, ctx, a.gstRegistrationId, p.party);
    await tx.insertInto('invoices').values({
      print_details: JSON.stringify(print),
      entered: JSON.stringify({ ...a, replacesVoucherId: undefined, proformaInvoiceId: undefined }), replaces_voucher_id: a.replacesVoucherId ?? null,
      tds_section: p.tds ? a.tdsSection ?? null : null, tds_code: p.tds ? a.tdsCode ?? null : null,
      voucher_id: v.id, org_id: ctx.orgId, company_id: companyId, kind: a.kind, gst_registration_id: a.gstRegistrationId ?? null,
      supplier_state: p.supplierState, place_of_supply: p.pos ?? null, inter_state: p.interState, reverse_charge: a.reverseCharge, supply_type: a.supplyType,
      party_gstin: p.party.gstin, supplier_invoice_no: a.supplierInvoiceNo ?? null, supplier_invoice_date: a.supplierInvoiceDate ?? null,
      bill_name: billName(a.supplierInvoiceNo ?? v.number, fy),
      against_voucher_id: a.againstVoucherId ?? null, taxable: t.taxable, cgst: t.cgst, sgst: t.sgst, igst: t.igst, cess: t.cess,
      round_off: t.roundOff, total: t.grandTotal, tds_rate: p.tds ? a.tdsRate! : null, tds_amount: p.tds ?? '0.00',
    }).execute();
    await tx.insertInto('invoice_lines').values(a.lines.map((l, i) => {
      const c = p.calc.lines[i], it = l.itemId ? p.items.get(l.itemId)! : undefined;
      return {
        org_id: ctx.orgId, company_id: companyId, voucher_id: v.id, line_no: i + 1, item_id: l.itemId ?? null, ledger_id: l.ledgerId,
        description: l.description ?? it?.name ?? null, hsn: l.hsn ?? it?.hsn ?? null, qty: l.qty ?? null, unit: l.unit ?? it?.unit ?? null,
        rate: l.rate ?? null, gross: c.gross, discount: c.discount, taxable: c.taxable, gst_rate: l.gstRate, cess_rate: l.cessRate ?? '0',
        cgst: c.cgst, sgst: c.sgst, igst: c.igst, cess: c.cess, itc_eligible: l.itcEligible,
      };
    })).execute();
    const links = a.lines.flatMap((l, i) => l.tradeLineId ? [{ org_id: ctx.orgId, company_id: companyId, voucher_id: v.id, line_no: i + 1, trade_line_id: l.tradeLineId, qty: l.qty! }] : []);
    if (links.length) await tx.insertInto('trade_invoice_links').values(links).execute();
    await this.moveStock(tx, ctx, a, v.id, p, skipStock);
    if (a.replacesVoucherId) await assertStock(tx, companyId);
    if (proformaRow) {
      await tx.updateTable('proforma_invoices')
        .set({ status: 'converted', converted_voucher_id: v.id, converted_at: sql`now()`, version: sql`version + 1`, updated_at: sql`now()` })
        .where('id', '=', proformaRow.id)
        .execute();
      await recordEdit(tx, ctx, {
        companyId, entity: 'proforma_invoice', entityId: proformaRow.id, action: 'alter',
        before: { id: proformaRow.id, number: proformaRow.number, status: proformaRow.status, convertedVoucherId: null },
        after: { id: proformaRow.id, number: proformaRow.number, status: 'converted', convertedVoucherId: v.id, convertedNumber: v.number },
      });
    }
    return { created: true, invoice: { ...(await this.render(tx, ctx, v.id)), warnings: p.warnings } };
  }

  get(ctx: RequestCtx, id: string) {
    if (!UUID.test(id)) throw new AppError('NOT_FOUND', 'Not found.', 404);
    return withOrgTx(this.db, ctx.orgId, (tx) => this.render(tx, ctx, id));
  }

  async list(ctx: RequestCtx, q: Record<string, string | undefined>) {
    const kind = q.type as InvoiceKind | undefined;
    if (kind && !KINDS.includes(kind)) throw bad('Unknown type.', 'type');
    const limit = Math.min(Math.max(parseInt(q.limit ?? '200', 10) || 200, 1), 200);
    let cur: [string, string, string] | null = null;
    if (q.cursor) {
      try {
        const c = JSON.parse(Buffer.from(q.cursor, 'base64url').toString());
        if (!/^\d{4}-\d{2}-\d{2}$/.test(c[0]) || isNaN(Date.parse(c[1])) || !UUID.test(c[2])) throw 0;
        cur = [c[0], c[1], c[2]];
      } catch { throw new AppError('BAD_CURSOR', 'Invalid cursor.', 400, 'cursor'); }
    }
    const rows = await withOrgTx(this.db, ctx.orgId, (tx) => tx.selectFrom('invoices as i').innerJoin('vouchers as v', 'v.id', 'i.voucher_id')
      .innerJoin('ledgers as l', 'l.id', 'v.party_ledger_id')
      .select(['v.id', 'i.kind', 'v.number', 'v.status', sql<string>`coalesce(i.print_details->'party'->>'name', l.name)`.as('party'), 'i.taxable', 'i.total', 'i.supplier_invoice_no as supplierInvoiceNo',
        ymd('v.date').as('date'), sql<string>`(i.cgst + i.sgst + i.igst + i.cess)::text`.as('tax'), sql<string>`v.created_at::text`.as('createdAt')])
      .where('i.company_id', '=', ctx.companyId!).$if(!!kind, (x) => x.where('i.kind', '=', kind!))
      .$if(!!cur, (x) => x.where(sql<boolean>`(v.date, v.created_at, v.id) < (${cur![0]}::date, ${cur![1]}::timestamptz, ${cur![2]}::uuid)`))
      .orderBy('v.date', 'desc').orderBy('v.created_at', 'desc').orderBy('v.id', 'desc').limit(limit + 1).execute());
    const page = rows.slice(0, limit), last = page[page.length - 1];
    const nextCursor = rows.length > limit ? Buffer.from(JSON.stringify([last.date, last.createdAt, last.id])).toString('base64url') : null;
    return { data: page.map(({ createdAt, ...r }) => r), meta: { nextCursor } };
  }

  // ---------- internals ----------
  async resolveInvoice(tx: Tx, ctx: RequestCtx, a: Omit<InvoiceInput, 'kind'> & { kind: InvoiceKind }, opts: { includeEntries?: boolean; blockCredit?: boolean } = {}) {
    const { includeEntries = true, blockCredit = true } = opts;
    const companyId = ctx.companyId!;
    const outward = a.kind === 'sales' || a.kind === 'credit_note';
    const reg = a.gstRegistrationId ? await tx.selectFrom('gst_registrations').select(['id', 'state_code', 'lut_ref'])
      .where('id', '=', a.gstRegistrationId).where('company_id', '=', companyId).where('active', '=', true).executeTakeFirst() : undefined;
    if (a.gstRegistrationId && !reg) throw bad('Choose a GST registration of this company.', 'gstRegistrationId');

    const ids = [...new Set([a.partyLedgerId, ...a.lines.map((l) => l.ledgerId)])];
    const ledgers = await tx.selectFrom('ledgers as l').innerJoin('groups as g', 'g.id', 'l.group_id')
      .select(['l.id', 'l.name', 'l.billwise', 'l.gstin', 'l.party_state_code', 'l.address', 'l.credit_limit', 'l.default_credit_days', 'g.behaves_as', 'g.nature'])
      .where('l.company_id', '=', companyId).where('l.active', '=', true).where('l.id', 'in', ids).execute();
    const byId = new Map(ledgers.map((l) => [l.id, l]));
    const party = byId.get(a.partyLedgerId);
    if (!party) throw new AppError('LEDGER_NOT_FOUND', 'Ledger not found.', 404, 'partyLedgerId');
    if (!['sundry_debtor', 'sundry_creditor', 'cash', 'bank'].includes(party.behaves_as ?? '')) {
      throw bad('Choose a customer, supplier, cash or bank ledger.', 'partyLedgerId');
    }
    a.lines.forEach((l, i) => {
      const x = byId.get(l.ledgerId);
      if (!x) throw new AppError('LEDGER_NOT_FOUND', 'Ledger not found.', 404, `lines[${i}].ledgerId`);
      const ok = outward ? x.nature === 'income' : (x.nature === 'expense' || x.nature === 'asset') && !x.behaves_as;
      if (!ok) throw bad(outward ? 'Choose an income ledger.' : 'Choose an expense or asset ledger.', `lines[${i}].ledgerId`);
    });
    const itemIds = [...new Set(a.lines.flatMap((l) => (l.itemId ? [l.itemId] : [])))];
    const items = new Map((itemIds.length ? await tx.selectFrom('items').select(['id', 'name', 'kind', 'hsn', 'unit'])
      .where('company_id', '=', companyId).where('active', '=', true).where('id', 'in', itemIds).execute() : []).map((i) => [i.id, i]));
    a.lines.forEach((l, i) => {
      if (!l.itemId) return;
      if (!items.has(l.itemId)) throw new AppError('ITEM_NOT_FOUND', 'Item not found.', 404, `lines[${i}].itemId`);
      if (items.get(l.itemId)!.kind === 'goods' && (!l.qty || money(() => parseQty(l.qty, `lines[${i}].qty`)).isZero())) {
        throw bad('Enter a quantity.', `lines[${i}].qty`);
      }
    });

    const partyState = party.gstin?.slice(0, 2) ?? party.party_state_code ?? null;
    const taxed = a.lines.some((l) => Number(l.gstRate) > 0 || Number(l.cessRate ?? 0) > 0);
    if (isExport(a.supplyType) && (party.gstin || party.party_state_code)) {
      throw bad('An export goes to a buyer outside India. Choose a ledger with no GSTIN and no Indian state.', 'partyLedgerId');
    }
    if ((isSez(a.supplyType) || a.supplyType === 'deemed_export') && !party.gstin) {
      throw bad("This type of supply needs the buyer's GSTIN. Add it on their ledger.", 'partyLedgerId');
    }
    if ((taxed || a.supplyType !== 'regular') && !reg) throw new AppError('GST_REGISTRATION_REQUIRED', 'Choose the GST registration this invoice belongs to.', 400, 'gstRegistrationId');
    // A supply that leaves India has no Indian place of supply.
    const pos = isExport(a.supplyType) ? undefined : a.placeOfSupply ?? (outward ? partyState ?? reg?.state_code : reg?.state_code);
    const supplierState = outward ? reg?.state_code ?? null : partyState;
    if (taxed && !outward) {
      if (!a.reverseCharge && !party.gstin) {
        throw new AppError('UNREGISTERED_SUPPLIER', "This supplier has no GSTIN, so they can't charge GST. Add the GSTIN, set the rate to 0, or use reverse charge.", 400, 'partyLedgerId');
      }
      if (!supplierState) throw new AppError('PARTY_STATE_REQUIRED', "Enter the supplier's state first.", 400, 'partyLedgerId');
    }
    const route = supplyRoute(supplierState, pos, a.supplyType);
    const interState = !!reg && route.interState;
    const calc: InvoiceCalc = money(() => computeInvoice({ interState, lines: a.lines, roundToRupee: a.roundToRupee, reverseCharge: a.reverseCharge, untaxed: !route.taxCharged }));
    const t = calc.totals;
    if (parseMoney(t.grandTotal).lte(0)) throw new AppError('INVALID_AMOUNT', 'The invoice total must be more than zero.', 400, 'lines');
    const tds = a.tdsRate ? money(() => computeTds(t.taxable, a.tdsRate!)) : undefined;
    const payable = toMoneyString(parseMoney(t.grandTotal).minus(tds ? parseMoney(tds) : ZERO()));

    // ---- ledger entries: party first ----
    let entries: { ledgerId: string; signed: string }[] = [];
    if (includeEntries) {
      const taxL = reg ? await tx.selectFrom('gst_tax_ledgers').select(['kind', 'head', 'ledger_id']).where('gst_registration_id', '=', reg.id).execute() : [];
      const taxId = (kind: string, head: string) => taxL.find((x) => x.kind === kind && x.head === head)!.ledger_id;
      const role = async (r: 'round_off' | 'tds_payable', name: string) => {
        const l = await tx.selectFrom('ledgers').select('id').where('company_id', '=', companyId).where('role', '=', r).executeTakeFirst();
        if (!l) throw new AppError('LEDGER_MISSING', `The ${name} ledger is missing.`, 409);
        return l.id;
      };
      // Written for sales and purchase; notes are the exact mirror.
      const sign = a.kind === 'sales' || a.kind === 'debit_note' ? 1 : -1;
      const acc = new Map<string, Decimal>(), order: string[] = [];
      const add = (id: string, v: Decimal) => {
        if (!acc.has(id)) { acc.set(id, ZERO()); order.push(id); }
        acc.set(id, acc.get(id)!.plus(v));
      };
      const own = (k: (typeof HEADS)[number], i: number) => parseMoney(calc.lines[i][k]);
      if (outward) {
        a.lines.forEach((l, i) => add(l.ledgerId, parseMoney(calc.lines[i].taxable).neg().times(sign)));
        if (!a.reverseCharge) for (const h of HEADS) if (!parseMoney(t[h]).isZero()) add(taxId('output', h), parseMoney(t[h]).neg().times(sign));
      } else {
        // Dr on purchase is -sign here: purchase has sign -1 (party is credited).
        a.lines.forEach((l, i) => {
          const tax = HEADS.reduce((s, h) => s.plus(own(h, i)), ZERO());
          add(l.ledgerId, parseMoney(calc.lines[i].taxable).plus(l.itcEligible ? ZERO() : tax).times(-sign));
        });
        for (const h of HEADS) {
          const credit = a.lines.reduce((s, l, i) => (l.itcEligible ? s.plus(own(h, i)) : s), ZERO());
          if (!credit.isZero()) add(taxId('input', h), credit.times(-sign));
          if (a.reverseCharge && !parseMoney(t[h]).isZero()) add(taxId('rcm', h), parseMoney(t[h]).times(sign));
        }
        if (tds && !parseMoney(tds).isZero()) add(await role('tds_payable', 'TDS Payable'), parseMoney(tds).times(sign));
      }
      if (!parseMoney(t.roundOff).isZero()) add(await role('round_off', 'Round Off'), parseMoney(t.roundOff).times(-sign));
      entries = [
        { ledgerId: a.partyLedgerId, signed: toMoneyString(parseMoney(payable).times(sign)) },
        ...order.map((id) => ({ ledgerId: id, signed: toMoneyString(acc.get(id)!) })),
      ];
    }

    const std = standardGstRates(a.date).map(Number);
    const odd = [...new Set(a.lines.map((l) => Number(l.gstRate)).filter((r) => !std.includes(r)))];
    const warnings = odd.map((r) => `${r}% is not a standard GST rate on this date. Check it.`);
    if (outward && taxed && reg && !isExport(a.supplyType) && !a.placeOfSupply && !partyState && party.behaves_as === 'sundry_debtor') {
      warnings.push(`${party.name} has no state or GSTIN, so this is taxed as a sale within ${STATES[reg.state_code] ?? reg.state_code}. Choose the place of supply if the buyer is elsewhere.`);
    }
    if (!route.taxCharged && reg && !reg.lut_ref) warnings.push('No LUT or bond number is saved for this GSTIN. Add it under Set up so it prints on the invoice.');
    if (isExport(a.supplyType) && !party.address) warnings.push(`${party.name} has no address. An export invoice needs the buyer's address and country.`);
    const over = a.kind === 'sales' ? await this.overLimit(tx, ctx, party, payable, a.replacesVoucherId) : undefined;
    if (over) warnings.push(blockCredit && over.blocks ? `${over.words} It can't be saved: this company blocks sales over the limit.` : over.words);
    return { party, items, pos, supplierState, interState, calc, tds, payable, entries, warnings, over };
  }

  /** What the customer would owe in all, later-dated entries included, so a backdated invoice can't slip under the limit. */
  private async overLimit(tx: Tx, ctx: RequestCtx, party: { id: string; name: string; credit_limit: string | null }, amount: string, replacing?: string) {
    if (party.credit_limit === null) return undefined;
    // When previewing a correction the old invoice is still in the books; when saving it is already cancelled.
    const old = replacing ? await tx.selectFrom('voucher_entries as e').innerJoin('vouchers as v', 'v.id', 'e.voucher_id').select(sql<string>`coalesce(sum(e.amount), 0)::text`.as('amount'))
      .where('e.voucher_id', '=', replacing).where('e.ledger_id', '=', party.id).where('v.company_id', '=', ctx.companyId!).where('v.status', '=', 'active').executeTakeFirstOrThrow() : undefined;
    const owes = (await ledgerBalance(tx, party.id, '9999-12-31')).plus(parseMoney(amount)).minus(old && Number(old.amount) ? parseMoney(old.amount) : ZERO());
    if (owes.lte(parseMoney(party.credit_limit))) return undefined;
    const co = await tx.selectFrom('companies').select('credit_limit_mode').where('id', '=', ctx.companyId!).executeTakeFirstOrThrow();
    return { blocks: co.credit_limit_mode === 'block', words: `${party.name} would owe ${formatINR(owes)}, above the credit limit of ${formatINR(party.credit_limit)}.` };
  }

  private async cancelReplaced(tx: Tx, ctx: RequestCtx, co: Parameters<PostingService['cancelIn']>[2], a: InvoiceInput) {
    if (!(PERMISSIONS[ctx.role!] as string[]).includes('voucher.cancel')) throw new AppError('FORBIDDEN', "You don't have access to do this.", 403);
    const linked = await tx.selectFrom('trade_invoice_links').select('voucher_id').where('company_id', '=', ctx.companyId!).where('voucher_id', '=', a.replacesVoucherId!).executeTakeFirst();
    if (linked) throw new AppError('LINKED_DOCUMENT', 'Cancel this invoice and invoice the source order or note again to correct it.', 409);
    const old = await tx.selectFrom('invoices').select('kind').where('voucher_id', '=', a.replacesVoucherId!).where('company_id', '=', ctx.companyId!).executeTakeFirst();
    if (old?.kind !== a.kind) throw bad('Choose an invoice of the same type to correct.', 'replacesVoucherId');
    await this.posting.cancelIn(tx, ctx, co, a.replacesVoucherId!, true);
  }

  async buildPrintDetails(tx: Tx, ctx: RequestCtx, gstRegistrationId: string | undefined, party: { name: string; address: string | null; gstin: string | null; party_state_code: string | null }): Promise<PrintDetails> {
    const co = await tx.selectFrom('companies').select(['name', 'address', 'phone', 'email', 'state_code', 'bank_details', 'invoice_terms'])
      .where('id', '=', ctx.companyId!).executeTakeFirstOrThrow();
    const reg = gstRegistrationId ? await tx.selectFrom('gst_registrations').select(['gstin', 'state_code', 'address', 'lut_ref'])
      .where('id', '=', gstRegistrationId).where('company_id', '=', ctx.companyId!).executeTakeFirst() : undefined;
    return {
      company: { name: co.name, address: reg?.address ?? co.address, gstin: reg?.gstin ?? null, stateCode: reg?.state_code ?? co.state_code, phone: co.phone, email: co.email },
      party: { name: party.name, address: party.address, gstin: party.gstin, stateCode: party.gstin?.slice(0, 2) ?? party.party_state_code },
      bankDetails: co.bank_details, terms: co.invoice_terms, lutRef: reg?.lut_ref ?? null,
    };
  }

  private async entryView(tx: Tx, p: { entries: { ledgerId: string; signed: string }[] }, _a: InvoiceInput) {
    const ls = await tx.selectFrom('ledgers').select(['id', 'name']).where('id', 'in', p.entries.map((e) => e.ledgerId)).execute();
    const name = new Map(ls.map((l) => [l.id, l.name]));
    return p.entries.filter((e) => !parseMoney(e.signed).isZero()).map((e) => {
      const d = parseMoney(e.signed);
      return { ledgerName: name.get(e.ledgerId), dr: d.gt(0) ? toMoneyString(d) : '', cr: d.lt(0) ? toMoneyString(d.neg()) : '' };
    });
  }

  private async checkDuplicate(tx: Tx, ctx: RequestCtx, a: InvoiceInput, fy: string) {
    if (!a.supplierInvoiceNo) return;
    const d = await tx.selectFrom('invoices as i').innerJoin('vouchers as v', 'v.id', 'i.voucher_id').select('v.number')
      .where('i.company_id', '=', ctx.companyId!).where('i.kind', '=', 'purchase').where('v.status', '=', 'active')
      .where('v.party_ledger_id', '=', a.partyLedgerId).where('v.fy', '=', fy).where(sql<boolean>`lower(i.supplier_invoice_no) = lower(${a.supplierInvoiceNo})`)
      .executeTakeFirst();
    if (d) throw new AppError('DUPLICATE_BILL', `This supplier's bill ${a.supplierInvoiceNo} is already entered as ${d.number}.`, 409, 'supplierInvoiceNo');
  }

  /** The series of this registration, or the company's own when it has none. */
  private async typeFor(tx: Tx, ctx: RequestCtx, a: InvoiceInput) {
    const types = await tx.selectFrom('voucher_types').select(['id', 'gst_registration_id']).where('company_id', '=', ctx.companyId!)
      .where('base_type', '=', a.kind).where('numbering', '=', 'auto').where('source_app_id', 'is', null).orderBy('name').execute();
    const t = types.find((x) => x.gst_registration_id && x.gst_registration_id === a.gstRegistrationId) ?? types.find((x) => !x.gst_registration_id);
    if (!t) throw new AppError('VOUCHER_TYPE_NOT_FOUND', 'Voucher type not found.', 404);
    return t.id;
  }

  /** A note against an invoice settles what is still pending on it; anything beyond that stays on account. */
  private async refBill(tx: Tx, ctx: RequestCtx, a: InvoiceInput, payable: string): Promise<BillIn[] | null> {
    if (a.kind === 'sales' || a.kind === 'purchase') {
      if (a.againstVoucherId) throw bad('Only a credit or debit note is raised against an invoice.', 'againstVoucherId');
      return null;
    }
    if (!a.againstVoucherId) return [{ kind: 'on_account', amount: payable }];
    const o = await tx.selectFrom('invoices as i').innerJoin('vouchers as v', 'v.id', 'i.voucher_id')
      .select(['v.id', 'v.number', 'v.party_ledger_id', 'i.kind', 'i.bill_name', ymd('v.date').as('date'), 'i.gst_registration_id', 'i.reverse_charge', 'i.supply_type'])
      .where('v.id', '=', a.againstVoucherId).where('v.company_id', '=', ctx.companyId!).where('v.status', '=', 'active').executeTakeFirst();
    const want = a.kind === 'credit_note' ? 'sales' : 'purchase';
    if (!o || o.kind !== want || o.party_ledger_id !== a.partyLedgerId) throw bad(`Choose an active ${want} invoice of this party.`, 'againstVoucherId');
    if (o.gst_registration_id !== (a.gstRegistrationId ?? null) || o.reverse_charge !== a.reverseCharge) {
      throw bad('Use the same GST registration and reverse-charge setting as the original invoice.', 'gstRegistrationId');
    }
    if (o.supply_type !== a.supplyType) throw bad('Use the same type of supply as the original invoice.', 'supplyType');
    if (a.date < o.date) throw bad("A note can't be dated before its invoice.", 'date');
    await this.checkReturnQty(tx, ctx, a, o.id);
    const pend = (await this.posting.billPending(tx, ctx.companyId!, a.partyLedgerId, o.bill_name)).times(want === 'sales' ? 1 : -1);
    const use = pend.gt(0) ? (pend.lt(parseMoney(payable)) ? pend : parseMoney(payable)) : ZERO();
    const rest = parseMoney(payable).minus(use);
    return [
      ...(use.gt(0) ? [{ kind: 'agst_ref' as const, billName: o.bill_name, amount: toMoneyString(use) }] : []),
      ...(rest.gt(0) ? [{ kind: 'on_account' as const, amount: toMoneyString(rest) }] : []),
    ];
  }

  /** Can't return more of an item than the invoice had, counting earlier notes. */
  private async checkReturnQty(tx: Tx, ctx: RequestCtx, a: InvoiceInput, originalId: string) {
    const originals = await tx.selectFrom('invoices').select('entered').where('company_id', '=', ctx.companyId!).where('voucher_id', '=', originalId).executeTakeFirstOrThrow();
    const previous = await tx.selectFrom('invoices as i').innerJoin('vouchers as v','v.id','i.voucher_id').select('i.entered')
      .where('i.company_id','=',ctx.companyId!).where('i.against_voucher_id','=',originalId).where('v.status','=','active').execute();
    const originalLines = (originals.entered as InvoiceInput | null)?.lines ?? [];
    if (originalLines.length) {
      const requested = [...previous.flatMap(n=>(n.entered as InvoiceInput | null)?.lines ?? []), ...a.lines];
      const keys = new Set(a.lines.filter(l=>l.itemId).map(l=>locationKey(l.itemId!, l.warehouseId??null, l.batchId??null)));
      for(const key of keys) {
        const same=(l:InvoiceLineIn)=>l.itemId && locationKey(l.itemId,l.warehouseId??null,l.batchId??null)===key;
        const total = originalLines.filter(same).reduce((n,l)=>n.plus(parseQty(l.qty!)),ZERO()).toString();
        try { pendingQuantity(total,requested.filter(same).map(l=>l.qty!)); }
        catch { throw new AppError('RETURN_TOO_MUCH','Return only the remaining quantity from the original godown and batch.',400,'lines'); }
      }
    }
    const { rows } = await sql<{ item_id: string; left: string }>`
      select l.item_id, sum(case when l.voucher_id = ${originalId} then l.qty else -l.qty end)::text as left
      from invoice_lines l join invoices i on i.voucher_id = l.voucher_id join vouchers v on v.id = l.voucher_id
      where l.company_id = ${ctx.companyId!} and l.item_id is not null and v.status = 'active'
        and (l.voucher_id = ${originalId} or i.against_voucher_id = ${originalId}) group by 1`.execute(tx);
    const left = new Map(rows.map((r) => [r.item_id, parseQtySigned(r.left)]));
    const want = new Map<string, Decimal>();
    for (const l of a.lines) if (l.itemId && l.qty) want.set(l.itemId, (want.get(l.itemId) ?? ZERO()).plus(parseQty(l.qty)));
    for (const [item, q] of want) {
      const have = left.get(item) ?? ZERO();
      if (q.gt(have)) throw new AppError('RETURN_TOO_MUCH', `Only ${have.toString()} can still be returned against this invoice.`, 400, 'lines');
    }
  }

  private async moveStock(tx: Tx, ctx: RequestCtx, a: InvoiceInput, voucherId: string, p: Awaited<ReturnType<InvoicesService['resolveInvoice']>>, skip = new Set<number>()) {
    for (const [i, l] of a.lines.entries()) if (!skip.has(i) && l.itemId) await checkLocation(tx, ctx.companyId!, l.itemId, l.warehouseId, l.batchId, a.date, a.kind === 'sales' || a.kind === 'debit_note');
    const returnSources = new Map<string,string>();
    if (a.kind === 'credit_note' && a.againstVoucherId) {
      const sources = await tx.selectFrom('trade_invoice_links as x').innerJoin('trade_lines as l','l.id','x.trade_line_id').innerJoin('trade_docs as d','d.id','l.doc_id')
        .select(['l.item_id','l.entered','d.stock_doc_id']).where('x.company_id','=',ctx.companyId!).where('x.voucher_id','=',a.againstVoucherId).execute();
      for (const s of sources) if(s.stock_doc_id) { const l=s.entered as InvoiceLineIn; returnSources.set(locationKey(s.item_id,l.warehouseId??null,l.batchId??null),s.stock_doc_id); }
    }
    const moves = a.lines.flatMap((l, i) => {
      if (skip.has(i) || !l.itemId || p.items.get(l.itemId)!.kind !== 'goods') return [];
      const c = p.calc.lines[i];
      const tax = HEADS.reduce((s, h) => s.plus(parseMoney(c[h])), ZERO());
      const kind = a.kind === 'purchase' ? 'in' as const : a.kind === 'credit_note' ? 'return' as const : 'out' as const;
      return [{
        org_id: ctx.orgId, company_id: ctx.companyId!, voucher_id: voucherId, stock_doc_id: null, date: a.date, item_id: l.itemId, kind,
        warehouse_id: l.warehouseId ?? null, batch_id: l.batchId ?? null, qty: l.qty!, value: kind === 'in' ? toMoneyString(parseMoney(c.taxable).plus(l.itcEligible ? ZERO() : tax)) : null,
        share: null, of_voucher_id: kind === 'return' ? returnSources.get(locationKey(l.itemId,l.warehouseId??null,l.batchId??null)) ?? a.againstVoucherId ?? null : null,
      }];
    });
    if (!moves.length) return;
    await tx.insertInto('stock_moves').values(moves).execute();
    await assertStock(tx, ctx.companyId!);
  }

  private async checkCancel(tx: Tx, ctx: RequestCtx, id: string) {
    const note = await tx.selectFrom('invoices as i').innerJoin('vouchers as v', 'v.id', 'i.voucher_id').select('v.number')
      .where('i.company_id', '=', ctx.companyId!).where('i.against_voucher_id', '=', id).where('v.status', '=', 'active').executeTakeFirst();
    if (note) throw new AppError('HAS_DEPENDENTS', `Cancel ${note.number} first.`, 409);
    const landed = await tx.selectFrom('stock_docs').select('number').where('company_id', '=', ctx.companyId!)
      .where('against_voucher_id', '=', id).where('status', '=', 'active').executeTakeFirst();
    if (landed) throw new AppError('HAS_DEPENDENTS', `Cancel ${landed.number} first.`, 409);
    const { rows } = await sql<{ number: string }>`
      select v2.number from bill_allocations b join voucher_entries e on e.id = b.entry_id
        join bill_allocations b2 on b2.company_id = b.company_id and b2.party_ledger_id = b.party_ledger_id and b2.bill_name = b.bill_name and b2.kind = 'agst_ref'
        join voucher_entries e2 on e2.id = b2.entry_id join vouchers v2 on v2.id = e2.voucher_id
      where e.voucher_id = ${id} and b.kind = 'new_ref' and v2.id <> ${id} and v2.status = 'active' limit 1`.execute(tx);
    if (rows[0]) throw new AppError('HAS_DEPENDENTS', `${rows[0].number} settles this bill. Cancel or change it first.`, 409);
  }

  private async render(tx: Tx, ctx: RequestCtx, id: string) {
    const i = await tx.selectFrom('invoices as i').innerJoin('vouchers as v', 'v.id', 'i.voucher_id').innerJoin('ledgers as l', 'l.id', 'v.party_ledger_id')
      .select(['v.id', 'i.kind as type', 'v.number', 'v.status', 'v.narration', 'v.party_ledger_id as partyLedgerId', 'l.name as party', 'i.party_gstin as partyGstin',
        'i.gst_registration_id as gstRegistrationId', 'i.place_of_supply as placeOfSupply', 'i.inter_state as interState', 'i.reverse_charge as reverseCharge', 'i.supply_type as supplyType',
        'i.supplier_invoice_no as supplierInvoiceNo', 'i.bill_name as billName', 'i.against_voucher_id as againstVoucherId', 'i.taxable', 'i.cgst', 'i.sgst', 'i.igst', 'i.cess',
        'i.round_off as roundOff', 'i.total', 'i.tds_amount as tdsAmount', 'i.print_details as print', ymd('v.date').as('date'), 'i.tds_section as tdsSection', 'i.tds_code as tdsCode', 'i.entered',
        sql<{ id: string; number: string } | null>`(select json_build_object('id', r.id, 'number', r.number) from vouchers r where r.id = i.replaces_voucher_id)`.as('replaces'),
        sql<{ id: string; number: string } | null>`(select json_build_object('id', p.id, 'number', p.number) from proforma_invoices p where p.converted_voucher_id = v.id)`.as('fromProforma'),
        sql<{ number: string; date: string } | null>`(select json_build_object('number', o.number, 'date', to_char(o.date, 'YYYY-MM-DD')) from vouchers o where o.id = i.against_voucher_id)`.as('against')])
      .where('v.id', '=', id).where('v.company_id', '=', ctx.companyId!).executeTakeFirst();
    if (!i) throw new AppError('NOT_FOUND', 'Not found.', 404);
    const lines = await tx.selectFrom('invoice_lines as x').leftJoin('items as t', 't.id', 'x.item_id')
      .select(['x.item_id as itemId', 'x.ledger_id as ledgerId', 'x.description', 'x.hsn', 'x.qty', 'x.unit', 'x.rate', 'x.gross', 'x.discount', 'x.taxable',
        'x.gst_rate as gstRate', 'x.cess_rate as cessRate', 'x.cgst', 'x.sgst', 'x.igst', 'x.cess', 'x.itc_eligible as itcEligible'])
      .where('x.voucher_id', '=', id).orderBy('x.line_no').execute();
    const es = await tx.selectFrom('voucher_entries as e').innerJoin('ledgers as l', 'l.id', 'e.ledger_id').select(['e.ledger_id', 'e.amount'])
      .where('e.voucher_id', '=', id).orderBy('e.line_no').execute();
    return {
      // An invoice keeps the name it was made with, even after the ledger is renamed.
      ...i, tradeLinked: !!(await tx.selectFrom('trade_invoice_links').select('voucher_id').where('voucher_id', '=', id).executeTakeFirst()), party: i.print?.party.name ?? i.party, taxBreakup: taxBreakup(lines, i.interState), payable: toMoneyString(parseMoney(i.total).minus(parseMoney(i.tdsAmount))), lines: lines.map((l,n)=>({...l,warehouseId:(i.entered as InvoiceInput | null)?.lines[n]?.warehouseId,batchId:(i.entered as InvoiceInput | null)?.lines[n]?.batchId})),
      entries: await this.entryView(tx, { entries: es.map((e) => ({ ledgerId: e.ledger_id, signed: e.amount })) }, undefined as never),
    };
  }
}
/** The preview's lines carry their rates in the request, the amounts in the calculation. */
export const breakupOf = (calc: InvoiceCalc, lines: InvoiceLineIn[], interState: boolean) =>
  taxBreakup(calc.lines.map((l, i) => ({ ...l, gstRate: String(lines[i].gstRate || '0') })), interState);
const parseQtySigned = (s: string): Decimal => (s.startsWith('-') ? parseQty(s.slice(1)).neg() : parseQty(s));
