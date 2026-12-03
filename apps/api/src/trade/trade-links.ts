import { fulfilQuantity, pendingQuantity, partialDiscount } from '@bahi/shared';
import { sql, Transaction } from 'kysely';
import { DB } from '../db/database';
import { AppError } from '../common/app-error';
import type { InvoiceInput, InvoiceLineIn } from '../invoices/invoices.service';
import type { RequestCtx } from '../auth/current';

type Tx = Transaction<DB>;
export async function tradeSource(tx: Tx, companyId: string, id: string) {
  const row = await tx.selectFrom('trade_lines as l').innerJoin('trade_docs as d', 'd.id', 'l.doc_id')
    .select(['l.id', 'l.doc_id', 'l.item_id', 'l.qty', 'l.entered', 'd.kind', 'd.status', 'd.party_ledger_id', 'd.number',
      sql<string>`to_char(d.date, 'YYYY-MM-DD')`.as('date'), 'd.entered as document'])
    .where('l.company_id', '=', companyId).where('l.id', '=', id).executeTakeFirst();
  if (!row) throw new AppError('NOT_FOUND', 'Source document line not found.', 404);
  return row;
}
export async function usedQuantities(tx: Tx, companyId: string, lineId: string) {
  const notes = await tx.selectFrom('trade_lines as l').innerJoin('trade_docs as d', 'd.id', 'l.doc_id')
    .select('l.qty').where('l.company_id', '=', companyId).where('l.source_line_id', '=', lineId).where('d.status', '!=', 'cancelled').execute();
  const bills = await tx.selectFrom('trade_invoice_links as l').innerJoin('vouchers as v', 'v.id', 'l.voucher_id')
    .select('l.qty').where('l.company_id', '=', companyId).where('l.trade_line_id', '=', lineId).where('v.status', '=', 'active').execute();
  return [...notes, ...bills].map(r => r.qty);
}
export async function pending(tx: Tx, companyId: string, id: string, qty: string) {
  return pendingQuantity(qty, await usedQuantities(tx, companyId, id));
}
export function checkQuantity(total: string, used: string[], requested: string) {
  try { fulfilQuantity(total, used, requested); }
  catch { throw new AppError('EXCESS_QUANTITY', 'Enter a positive quantity no greater than the pending quantity.', 409, 'lines'); }
}
export function portion(line: InvoiceLineIn, qty: string): InvoiceLineIn {
  return { ...line, qty, ...(line.discountAmount ? { discountAmount: partialDiscount(line.discountAmount, line.qty!, qty) } : {}) };
}
/** Validate every allocation under the company lock. Return lines whose stock already moved on a note. */
export async function validateTradeInvoice(tx: Tx, ctx: RequestCtx, a: InvoiceInput): Promise<Set<number>> {
  const skip = new Set<number>();
  const requested = new Map<string, string[]>();
  for (const [i, l] of a.lines.entries()) {
    if (!l.tradeLineId) continue;
    if (a.kind !== 'sales' && a.kind !== 'purchase') throw new AppError('BAD_REQUEST', 'Only sales and purchase invoices can fulfil trade documents.', 400);
    const s = await tradeSource(tx, ctx.companyId!, l.tradeLineId);
    const kinds = a.kind === 'sales' ? ['sales_order','delivery_note'] : ['purchase_order','receipt_note'];
    if (!kinds.includes(s.kind) || s.status !== 'open' || s.party_ledger_id !== a.partyLedgerId || l.itemId !== s.item_id || a.date < s.date) {
      throw new AppError('SOURCE_MISMATCH', 'Choose an open document of this party and item, dated on or before the invoice.', 409, 'lines');
    }
    const d = s.document as InvoiceInput;
    if ((d.gstRegistrationId ?? null) !== (a.gstRegistrationId ?? null) || d.supplyType !== a.supplyType || d.reverseCharge !== a.reverseCharge || (d.placeOfSupply ?? null) !== (a.placeOfSupply ?? null)) {
      throw new AppError('SOURCE_MISMATCH', 'Use the GST registration and supply settings of the source document.', 409);
    }
    const expected = portion(s.entered as InvoiceLineIn, l.qty!);
    // Receipt value is established before billing. Reject silent price/tax changes; cancel and re-enter the note to correct them.
    for (const field of ['rate','gstRate','cessRate','discountPct','discountAmount','taxInclusive','itcEligible','ledgerId','warehouseId','batchId'] as const) {
      if ((expected[field] ?? null) !== (l[field] ?? null)) throw new AppError('SOURCE_PRICE_MISMATCH', 'Keep the source rate, discount, tax and ledger. Correct the source document first if these changed.', 409, 'lines');
    }
    const used = requested.get(s.id) ?? await usedQuantities(tx, ctx.companyId!, s.id);
    checkQuantity(s.qty, used, l.qty!);
    requested.set(s.id, [...used, l.qty!]);
    if (s.kind.endsWith('_note')) skip.add(i);
  }
  return skip;
}
