import { Transaction } from 'kysely';
import type { DB } from '../db/database';
import type { Treatment } from '../db/schema';

/** The standard tax classes every company starts with; rates come from the dated GST pack. */
export const SEED_TAX_CLASSES: { name: string; treatment: Treatment; pack: string | null }[] = [
  { name: 'GST 0%', treatment: 'taxable', pack: 'GST0' },
  { name: 'GST 0.25%', treatment: 'taxable', pack: 'GST0_25' },
  { name: 'GST 3%', treatment: 'taxable', pack: 'GST3' },
  { name: 'GST 5%', treatment: 'taxable', pack: 'GST5' },
  { name: 'GST 18%', treatment: 'taxable', pack: 'GST18' },
  { name: 'GST 40%', treatment: 'taxable', pack: 'GST40' },
  { name: 'Exempt', treatment: 'exempt', pack: null },
  { name: 'Nil rated', treatment: 'nil_rated', pack: null },
  { name: 'Non-GST', treatment: 'non_gst', pack: null },
];

/** A new company gets a default branch (unregistered until its first GSTIN) and the standard tax classes. */
export async function seedMasters(tx: Transaction<DB>, orgId: string, companyId: string, stateCode: string) {
  await tx.insertInto('branches').values({
    org_id: orgId, company_id: companyId, name: 'Head office', state_code: stateCode, is_default: true,
  }).execute();
  await tx.insertInto('tax_classes').values(SEED_TAX_CLASSES.map((t) => ({
    org_id: orgId, company_id: companyId, name: t.name, default_treatment: t.treatment, pack_code: t.pack,
  }))).execute();
}
