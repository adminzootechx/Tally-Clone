import { randomUUID } from 'crypto';
import { Transaction } from 'kysely';
import type { DB } from '../db/database';

type Nature = 'asset' | 'liability' | 'income' | 'expense';
type Behaves = 'bank' | 'cash' | 'sundry_debtor' | 'sundry_creditor' | 'duties_taxes' | 'stock';
export interface SeedGroup { name: string; parent?: string; nature: Nature; affectsGrossProfit: boolean; behavesAs?: Behaves }

const P = (name: string, nature: Nature, affectsGrossProfit = false): SeedGroup => ({ name, nature, affectsGrossProfit });
const S = (name: string, parent: string, nature: Nature, behavesAs?: Behaves): SeedGroup =>
  ({ name, parent, nature, affectsGrossProfit: false, behavesAs });

/** Root groups outside operating activities in the cash flow statement; subgroups inherit. */
const CASH_FLOW: Record<string, 'investing' | 'financing'> = {
  'Capital Account': 'financing', 'Loans (Liability)': 'financing', 'Fixed Assets': 'investing', Investments: 'investing',
};

// Parents precede children.
export const SEED_GROUPS: SeedGroup[] = [
  P('Capital Account', 'liability'), P('Loans (Liability)', 'liability'), P('Current Liabilities', 'liability'),
  P('Fixed Assets', 'asset'), P('Investments', 'asset'), P('Current Assets', 'asset'),
  P('Branch / Divisions', 'liability'), P('Misc. Expenses (ASSET)', 'asset'), P('Suspense A/c', 'liability'),
  P('Sales Accounts', 'income', true), P('Purchase Accounts', 'expense', true), P('Direct Incomes', 'income', true),
  P('Indirect Incomes', 'income'), P('Direct Expenses', 'expense', true), P('Indirect Expenses', 'expense'),
  S('Reserves & Surplus', 'Capital Account', 'liability'),
  S('Bank OD A/c', 'Loans (Liability)', 'liability', 'bank'),
  S('Secured Loans', 'Loans (Liability)', 'liability'),
  S('Unsecured Loans', 'Loans (Liability)', 'liability'),
  S('Duties & Taxes', 'Current Liabilities', 'liability', 'duties_taxes'),
  S('Provisions', 'Current Liabilities', 'liability'),
  S('Sundry Creditors', 'Current Liabilities', 'liability', 'sundry_creditor'),
  S('Stock-in-Hand', 'Current Assets', 'asset', 'stock'),
  S('Deposits (Asset)', 'Current Assets', 'asset'),
  S('Loans & Advances (Asset)', 'Current Assets', 'asset'),
  S('Sundry Debtors', 'Current Assets', 'asset', 'sundry_debtor'),
  S('Cash-in-Hand', 'Current Assets', 'asset', 'cash'),
  S('Bank Accounts', 'Current Assets', 'asset', 'bank'),
];

const SEED_LEDGERS = [
  { name: 'Cash', group: 'Cash-in-Hand' },
  { name: 'Profit & Loss A/c', group: 'Capital Account' },
  { name: 'Round Off', group: 'Indirect Expenses', role: 'round_off' as const },
  { name: 'TDS Payable', group: 'Duties & Taxes', role: 'tds_payable' as const },
];

const VOUCHER_TYPES = [
  ['contra', 'Contra', 'CT'], ['payment', 'Payment', 'PY'], ['receipt', 'Receipt', 'RC'], ['journal', 'Journal', 'JV'],
  ['sales', 'Sales', 'SL'], ['purchase', 'Purchase', 'PU'], ['credit_note', 'Credit Note', 'CN'], ['debit_note', 'Debit Note', 'DN'],
] as const;

export async function seedChart(tx: Transaction<DB>, orgId: string, companyId: string): Promise<void> {
  const ids = new Map(SEED_GROUPS.map((g) => [g.name, randomUUID()]));
  await tx.insertInto('groups').values(SEED_GROUPS.map((g) => ({
    id: ids.get(g.name)!, org_id: orgId, company_id: companyId, name: g.name,
    parent_id: g.parent ? ids.get(g.parent)! : null, nature: g.nature,
    affects_gross_profit: g.affectsGrossProfit, behaves_as: g.behavesAs ?? null, is_system: true,
    cash_flow: g.parent ? null : CASH_FLOW[g.name] ?? null,
  }))).execute();
  await tx.insertInto('ledgers').values(SEED_LEDGERS.map((l) => ({
    org_id: orgId, company_id: companyId, name: l.name, group_id: ids.get(l.group)!, is_system: l.name === 'Profit & Loss A/c',
    role: 'role' in l ? l.role : null,
  }))).execute();
  await tx.insertInto('voucher_types').values(VOUCHER_TYPES.map(([base_type, name, prefix]) => ({
    org_id: orgId, company_id: companyId, base_type, name, prefix, numbering: 'auto' as const,
  }))).execute();
}
