import { sql, Transaction } from 'kysely';
import type { DB } from '../db/database';

/** Gap-free per (company, voucher type, FY); the UPDATE row lock serialises concurrent saves until commit. */
export async function nextNumber(
  tx: Transaction<DB>,
  a: { orgId: string; companyId: string; voucherTypeId: string; fy: string; prefix: string },
): Promise<string> {
  await sql`insert into voucher_number_seq (org_id, company_id, voucher_type_id, fy, next_no)
    values (${a.orgId}, ${a.companyId}, ${a.voucherTypeId}, ${a.fy}, 1) on conflict do nothing`.execute(tx);
  const { rows } = await sql<{ n: number }>`update voucher_number_seq set next_no = next_no + 1
    where company_id = ${a.companyId} and voucher_type_id = ${a.voucherTypeId} and fy = ${a.fy}
    returning next_no - 1 as n`.execute(tx);
  return `${a.prefix}/${String(rows[0].n).padStart(4, '0')}`;
}
