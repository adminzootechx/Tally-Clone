import type { SupplyType } from '@bahi/shared';
import type { ColumnType, Generated } from 'kysely';

type Id = Generated<string>;
type Ts = ColumnType<Date, Date | string | undefined, Date | string>;

export interface OrgsTable { id: Id; name: string; status: Generated<string>; created_at: Ts }
export interface UsersTable {
  id: Id; org_id: string; name: string; email: string; password_hash: string;
  status: Generated<string>; preferences: Generated<unknown>; created_at: Ts; is_org_owner: Generated<boolean>;
}
export interface SessionsTable { id: Id; org_id: string; user_id: string; token_hash: Buffer; expires_at: Date | string }
export interface CompaniesTable {
  id: Id; org_id: string; name: string; pan: string | null; tan: string | null;
  fy_start_month: Generated<number>; books_from: string | null; locked_until: string | null;
  credit_limit_mode: Generated<'warn' | 'block'>; voucher_correction: Generated<'alter' | 'reverse_only'>; state_code: string | null; created_at: Ts;
  address: string | null; phone: string | null; email: string | null; bank_details: string | null; invoice_terms: string | null;
}
export interface MembershipsTable {
  id: Id; org_id: string; user_id: string; company_id: string;
  role: 'owner' | 'admin' | 'accountant' | 'data_entry' | 'viewer' | 'auditor';
  gst_registration_ids: string[] | null; voucher_type_ids: string[] | null;
  post_limit: string | null; approve_limit: string | null;
}
export interface GstRegistrationsTable {
  id: Id; org_id: string; company_id: string; gstin: string; state_code: string;
  state_name: string; reg_type: string; label: string | null; active: Generated<boolean>; address: string | null; lut_ref: string | null;
}

export interface PackGstRatesTable {
  code: string; rate: string; cess_rate: string; valid_from: string; valid_to: string | null; source: string; reviewed_by: string | null;
}
export type Treatment = 'taxable' | 'exempt' | 'nil_rated' | 'non_gst';
export interface TaxClassesTable {
  id: Id; org_id: string; company_id: string; name: string; kind: Generated<'goods' | 'service'>; hsn_sac: string | null;
  default_treatment: Generated<Treatment>; pack_code: string | null; override_rate: string | null;
  active: Generated<boolean>; version: Generated<number>;
}
export interface BranchesTable {
  id: Id; org_id: string; company_id: string; gst_registration_id: string | null; name: string; address: string | null;
  state_code: string; is_default: Generated<boolean>; active: Generated<boolean>; version: Generated<number>;
}
export type PartyKind = 'customer' | 'supplier' | 'job_worker' | 'transporter' | 'agent' | 'lender' | 'employee';
export interface PartiesTable {
  id: Id; org_id: string; company_id: string; name: string; kinds: Generated<PartyKind[]>; pan: string | null;
  phone: string | null; email: string | null; msme_status: 'micro' | 'small' | 'medium' | null; msme_no: string | null;
  msme_registered_on: string | null; credit_days: number | null; credit_limit: string | null;
  blocked: Generated<boolean>; active: Generated<boolean>; version: Generated<number>;
}
export type RegType = 'regular' | 'composition' | 'sez' | 'uin' | 'non_resident' | 'tds' | 'tcs';
export interface PartyRegistrationsTable {
  id: Id; org_id: string; company_id: string; party_id: string; gstin: string; state_code: string;
  reg_type: Generated<RegType>; valid_from: string | null; valid_to: string | null;
}
export interface PartyAddressesTable {
  id: Id; org_id: string; company_id: string; party_id: string; kind: Generated<'billing' | 'shipping'>; label: string | null;
  address: string; state_code: string | null; pincode: string | null; is_default: Generated<boolean>;
}

type Nature = 'asset' | 'liability' | 'income' | 'expense';
export interface GroupsTable {
  id: Id; org_id: string; company_id: string; name: string; parent_id: string | null; nature: Nature;
  affects_gross_profit: Generated<boolean>;
  behaves_as: 'bank' | 'cash' | 'sundry_debtor' | 'sundry_creditor' | 'duties_taxes' | 'stock' | null; is_system: Generated<boolean>;
  cash_flow: 'operating' | 'investing' | 'financing' | null;
}
export interface LedgersTable {
  id: Id; org_id: string; company_id: string; group_id: string; name: string; alias: string | null; code: string | null;
  opening_amount: Generated<string>; billwise: Generated<boolean>; default_credit_days: number | null;
  credit_limit: string | null; cost_centre_applicable: Generated<boolean>; gstin: string | null;
  party_state_code: string | null; bank_account_no_last4: string | null; reconciled_upto: string | null;
  active: Generated<boolean>; is_system: Generated<boolean>; role: 'round_off' | 'tds_payable' | 'exchange' | 'unrealised_exchange' | null;
  currency: string | null;
  address: string | null; party_id: string | null;
}
export interface VoucherTypesTable {
  id: Id; org_id: string; company_id: string;
  base_type: 'contra' | 'payment' | 'receipt' | 'journal' | 'sales' | 'purchase' | 'credit_note' | 'debit_note';
  name: string; prefix: string; numbering: Generated<'auto' | 'manual'>;
  source_app_id: string | null; gst_registration_id: string | null;
}
export interface VouchersTable {
  id: Id; org_id: string; company_id: string; voucher_type_id: string; number: string; fy: string; date: string;
  narration: string | null; party_ledger_id: string | null; gst_registration_id: string | null;
  place_of_supply: string | null; mode: Generated<'accounting' | 'invoice'>; status: Generated<'active' | 'cancelled'>;
  source: Generated<'ui' | 'api'>; source_app_id: string | null; external_ref: string | null;
  idempotency_key: string | null; created_by_user_id: string | null; created_at: Ts; updated_at: Ts; version: Generated<number>;
  reversal_of_id: string | null;
}
export interface VoucherEntriesTable {
  id: Id; org_id: string; company_id: string; voucher_id: string; line_no: number; ledger_id: string;
  amount: string; line_narration: string | null; bank_date: string | null; instrument_no: string | null;
  instrument_date: string | null; payment_mode: string | null;
  fx_currency: string | null; fx_amount: string | null; fx_rate: string | null; fx_rate_date: string | null; fx_rate_source: string | null;
}
export interface BillAllocationsTable {
  id: Id; org_id: string; company_id: string; entry_id: string; party_ledger_id: string;
  kind: 'new_ref' | 'agst_ref' | 'advance' | 'on_account'; bill_name: string; bill_date: string;
  due_date: string | null; amount: string; fx_amount: string | null;
}
export interface BankFeedsTable {
  id: Id; org_id: string; company_id: string; ledger_id: string; token: string; senders: string[]; file_password: string | null; created_at: Ts;
}
export interface BankMailsTable {
  id: Id; org_id: string; company_id: string; feed_id: string; message_id: string; sender: string; subject: string; received_at: Ts;
  outcome: 'imported' | 'attention'; detail: string; added: Generated<number>; dismissed_at: Date | null; created_at: Ts;
}
export interface ExchangeRatesTable {
  id: Id; seq: Generated<string>; org_id: string; company_id: string; currency: string; rate_date: string; rate: string; source: string;
  created_by_user_id: string; created_at: Ts;
}
export interface FxRevaluationsTable {
  id: Id; org_id: string; company_id: string; date: string; rates: unknown; voucher_id: string; reversal_id: string;
}
export interface CostCategoriesTable { id: Id; org_id: string; company_id: string; name: string; created_at: Ts }
export interface CostCentresTable {
  id: Id; org_id: string; company_id: string; category_id: string; parent_id: string | null; name: string; active: Generated<boolean>; created_at: Ts;
}
export interface CostAllocationsTable { id: Id; org_id: string; company_id: string; entry_id: string; centre_id: string; seq: number; amount: string }
export interface AttachmentBlobsTable { org_id: string; company_id: string; sha256: string; data: Buffer }
export interface AttachmentsTable {
  id: Id; org_id: string; company_id: string; entity: 'voucher' | 'voucher_draft'; entity_id: string; name: string;
  content_type: string; size: number; sha256: string; created_by_user_id: string; created_at: Ts; removed_at: Date | null;
}
export interface RecurringVouchersTable {
  id: Id; org_id: string; company_id: string; name: string; frequency: 'weekly' | 'monthly' | 'quarterly' | 'yearly'; day: number;
  start_date: string; end_date: string | null; next_date: string | null; body: unknown; active: Generated<boolean>;
  last_voucher_id: string | null; created_by_user_id: string; created_at: Ts; version: Generated<number>;
}
export interface FixedAssetsTable {
  id: Id; org_id: string; company_id: string; name: string; tag: string | null; asset_ledger_id: string; depreciation_ledger_id: string;
  purchase_date: string; cost: string; salvage: Generated<string>; method: 'slm' | 'wdv'; life_months: number | null; rate_pct: string | null;
  location: string | null; custodian: string | null; status: Generated<'active' | 'disposed'>; disposed_on: string | null;
  depreciated_to: string | null; created_at: Ts;
}
export interface DepreciationRunsTable { id: Id; org_id: string; company_id: string; up_to: string; voucher_id: string }
export interface DepreciationLinesTable {
  id: Id; org_id: string; company_id: string; run_id: string; asset_id: string; from_date: string; to_date: string; amount: string;
}
export interface VoucherNumberSeqTable {
  org_id: string; company_id: string; voucher_type_id: string; fy: string; next_no: Generated<number>;
}
export interface EditLogTable {
  id: Id; org_id: string; company_id: string; entity: string; entity_id: string; action: string;
  before: unknown | null; after: unknown | null; actor_user_id: string | null; actor_app_id: string | null;
  ip: string | null; at: Generated<Date>;
}
export interface DocumentDraftsTable {
  id: Id; org_id: string; company_id: string; doc_type: 'voucher';
  status: Generated<'draft' | 'pending' | 'posted' | 'discarded'>;
  body: ColumnType<VoucherDraftBody, string, string>;
  idempotency_key: string; created_by_user_id: string; approved_by_user_id: string | null; return_reason: string | null;
  voucher_id: string | null; version: Generated<number>; created_at: Ts; updated_at: Ts;
}
export interface VoucherDraftBody {
  voucherTypeId: string; date: string; number?: string; narration?: string; partyLedgerId?: string;
  lines: { ledgerId: string; dr?: string; cr?: string; narration?: string; instrumentNo?: string;
    instrumentDate?: string; bills?: { kind: 'new_ref' | 'agst_ref' | 'advance' | 'on_account'; billName?: string; dueDate?: string; amount: string }[] }[];
}

export interface GstTaxLedgersTable {
  org_id: string; company_id: string; gst_registration_id: string;
  kind: 'output' | 'input' | 'rcm'; head: 'igst' | 'cgst' | 'sgst' | 'cess'; ledger_id: string;
}
export interface ItemsTable {
  id: Id; org_id: string; company_id: string; code: string | null; name: string; kind: Generated<'goods' | 'service'>; unit: string;
  hsn: string | null; gst_rate: Generated<string>; cess_rate: Generated<string>; valuation: Generated<'average' | 'fifo'>;
  opening_qty: Generated<string>; opening_value: Generated<string>; active: Generated<boolean>; tax_class_id: string | null;
}
export type InvoiceKind = 'sales' | 'purchase' | 'credit_note' | 'debit_note';
export interface InvoicesTable {
  voucher_id: string; org_id: string; company_id: string; kind: InvoiceKind; gst_registration_id: string | null;
  supplier_state: string | null; place_of_supply: string | null; inter_state: boolean; reverse_charge: boolean; party_gstin: string | null;
  supplier_invoice_no: string | null; supplier_invoice_date: string | null; bill_name: string; against_voucher_id: string | null;
  taxable: string; cgst: string; sgst: string; igst: string; cess: string; round_off: string; total: string;
  tds_rate: string | null; tds_amount: Generated<string>;
  print_details: ColumnType<PrintDetails | null, string | null, never>;
  tds_section: string | null; tds_code: string | null; replaces_voucher_id: string | null;
  supply_type: Generated<SupplyType>;
  entered: ColumnType<unknown, string | null, never>;
}
/** What the printed document shows, as it was when the invoice was made. */
export interface PrintDetails {
  company: { name: string; address: string | null; gstin: string | null; stateCode: string | null; phone: string | null; email: string | null };
  party: { name: string; address: string | null; gstin: string | null; stateCode: string | null };
  bankDetails: string | null; terms: string | null; lutRef?: string | null;
}
export interface InvoiceLinesTable {
  id: Id; org_id: string; company_id: string; voucher_id: string; line_no: number; item_id: string | null; ledger_id: string;
  description: string | null; hsn: string | null; qty: string | null; unit: string | null; rate: string | null;
  gross: string; discount: string; taxable: string; gst_rate: string; cess_rate: string;
  cgst: string; sgst: string; igst: string; cess: string; itc_eligible: Generated<boolean>;
}
export interface StockDocsTable {
  id: Id; org_id: string; company_id: string; kind: 'journal' | 'landed_cost' | 'delivery_note' | 'receipt_note' | 'transfer' | 'physical_stock'; number: string; fy: string; date: string;
  narration: string | null; add_cost: Generated<string>; against_voucher_id: string | null; status: Generated<'active' | 'cancelled'>;
  idempotency_key: string | null; created_by_user_id: string | null; created_at: Ts;
}
export interface StockMovesTable {
  warehouse_id: Generated<string | null>; batch_id: Generated<string | null>;
  seq: Generated<string>; org_id: string; company_id: string; voucher_id: string | null; stock_doc_id: string | null; date: string;
  item_id: string; kind: 'in' | 'out' | 'return' | 'cost' | 'consume' | 'produce'; qty: string; value: string | null;
  share: string | null; of_voucher_id: string | null;
}

export interface BankStatementLinesTable {
  id: Id; seq: Generated<string>; org_id: string; company_id: string; ledger_id: string; txn_date: string; description: string | null; ref: string | null;
  amount: string; balance: string | null; line_key: Buffer; imported_by: string | null; imported_at: Ts;
}
export interface BankMatchesTable { org_id: string; company_id: string; line_id: string; entry_id: string }
export interface ProformaNumberSeqTable {
  org_id: string; company_id: string; fy: string; next_no: Generated<number>;
}
export interface ProformaInvoicesTable {
  id: Id; org_id: string; company_id: string; number: string; fy: string; date: string;
  valid_until: string | null; due_date: string | null; status: Generated<'open' | 'converted' | 'cancelled'>;
  party_ledger_id: string; gst_registration_id: string | null; supplier_state: string | null; place_of_supply: string | null;
  inter_state: boolean; reverse_charge: boolean; supply_type: Generated<SupplyType>; party_gstin: string | null;
  round_to_rupee: Generated<boolean>; narration: string | null;
  taxable: string; cgst: string; sgst: string; igst: string; cess: string; round_off: string; total: string;
  print_details: ColumnType<PrintDetails | null, string | null, string | null>;
  entered: ColumnType<unknown, string | null, string | null>;
  converted_voucher_id: string | null; converted_at: Ts | null;
  idempotency_key: string | null; created_by_user_id: string | null;
  created_at: Ts; updated_at: Ts; version: Generated<number>;
}
export interface ProformaInvoiceLinesTable {
  id: Id; org_id: string; company_id: string; proforma_id: string; line_no: number;
  item_id: string | null; ledger_id: string; description: string | null; hsn: string | null;
  qty: string | null; unit: string | null; rate: string | null;
  gross: string; discount: string; taxable: string; gst_rate: string; cess_rate: string;
  cgst: string; sgst: string; igst: string; cess: string;
}

export interface TradeDocsTable {
 id: Id; org_id: string; company_id: string; kind: 'sales_order' | 'purchase_order' | 'delivery_note' | 'receipt_note';
 number: string; fy: string; date: string; expected_date: string | null; status: Generated<'open' | 'closed' | 'cancelled'>;
 party_ledger_id: string; entered: ColumnType<any, string, string>; total: string; stock_doc_id: string | null; idempotency_key: string;
 created_by_user_id: string; created_at: Generated<Date>; version: Generated<number>;
}
export interface TradeLinesTable {
 id: Id; org_id: string; company_id: string; doc_id: string; line_no: number; item_id: string; qty: string;
 source_line_id: string | null; entered: ColumnType<any, string, string>;
}
export interface TradeInvoiceLinksTable {
 org_id: string; company_id: string; voucher_id: string; line_no: number; trade_line_id: string; qty: string;
}
export interface InventoryMastersTable {
 id: Id; org_id: string; company_id: string; kind: 'warehouse'|'group'|'unit'|'price_list'; name:string; active:Generated<boolean>;
}
export interface StockBatchesTable {
 id:Id; org_id:string; company_id:string; item_id:string; name:string; manufactured_on:string|null; expires_on:string|null;
}
export interface ItemInventorySettingsTable {
 org_id:string; company_id:string; item_id:string; group_id:string|null; unit_id:string|null; alternate_unit_id:string|null; alternate_factor:string; reorder_qty:string;
}
export interface ItemPricesTable {
 id:Id; org_id:string; company_id:string; item_id:string; price_list_id:string; valid_from:string; valid_until:string|null; min_qty:string; rate:string;
}
export interface DB {
 inventory_masters:InventoryMastersTable;
 stock_batches:StockBatchesTable;
 item_inventory_settings:ItemInventorySettingsTable;
 item_prices:ItemPricesTable;
 trade_docs: TradeDocsTable;
 trade_lines: TradeLinesTable;
 trade_invoice_links: TradeInvoiceLinksTable;
  orgs: OrgsTable;
  users: UsersTable;
  sessions: SessionsTable;
  companies: CompaniesTable;
  memberships: MembershipsTable;
  gst_registrations: GstRegistrationsTable;
  pack_gst_rates: PackGstRatesTable;
  tax_classes: TaxClassesTable;
  branches: BranchesTable;
  parties: PartiesTable;
  party_registrations: PartyRegistrationsTable;
  party_addresses: PartyAddressesTable;
  groups: GroupsTable;
  ledgers: LedgersTable;
  voucher_types: VoucherTypesTable;
  vouchers: VouchersTable;
  voucher_entries: VoucherEntriesTable;
  bill_allocations: BillAllocationsTable;
  bank_feeds: BankFeedsTable;
  bank_mails: BankMailsTable;
  exchange_rates: ExchangeRatesTable;
  fx_revaluations: FxRevaluationsTable;
  cost_categories: CostCategoriesTable;
  cost_centres: CostCentresTable;
  cost_allocations: CostAllocationsTable;
  attachment_blobs: AttachmentBlobsTable;
  attachments: AttachmentsTable;
  recurring_vouchers: RecurringVouchersTable;
  fixed_assets: FixedAssetsTable;
  depreciation_runs: DepreciationRunsTable;
  depreciation_lines: DepreciationLinesTable;
  voucher_number_seq: VoucherNumberSeqTable;
  edit_log: EditLogTable;
  document_drafts: DocumentDraftsTable;
  gst_tax_ledgers: GstTaxLedgersTable;
  items: ItemsTable;
  invoices: InvoicesTable;
  invoice_lines: InvoiceLinesTable;
  stock_docs: StockDocsTable;
  stock_moves: StockMovesTable;
  bank_statement_lines: BankStatementLinesTable;
  bank_matches: BankMatchesTable;
  proforma_number_seq: ProformaNumberSeqTable;
  proforma_invoices: ProformaInvoicesTable;
  proforma_invoice_lines: ProformaInvoiceLinesTable;
}
