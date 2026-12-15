import { Transaction } from 'kysely';
import type { RequestCtx } from '../auth/current';
import type { DB } from '../db/database';

export type EditEntity = 'voucher' | 'voucher_draft' | 'ledger' | 'group' | 'company' | 'membership' | 'item' | 'gst_registration' | 'stock_doc' | 'bank' | 'proforma_invoice' | 'trade_doc' | 'inventory_master' | 'stock_batch' | 'item_price' | 'party' | 'branch' | 'tax_class' | 'cost_category' | 'cost_centre' | 'attachment' | 'recurring_voucher' | 'fixed_asset' | 'exchange_rate';

export async function recordEdit(
  tx: Transaction<DB>,
  ctx: RequestCtx,
  e: { companyId: string; entity: EditEntity; entityId: string; action: 'create' | 'alter' | 'cancel' | 'delete'; before?: unknown; after?: unknown },
): Promise<void> {
  const j = (v: unknown) => (v === undefined ? null : JSON.stringify(v));
  await tx.insertInto('edit_log').values({
    org_id: ctx.orgId, company_id: e.companyId, entity: e.entity, entity_id: e.entityId, action: e.action,
    before: j(e.before), after: j(e.after), actor_user_id: ctx.userId, ip: ctx.ip ?? null,
  }).execute();
}
