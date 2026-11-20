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
  credit_limit_mode: Generated<'warn' | 'block'>; state_code: string | null; created_at: Ts;
}
export interface MembershipsTable {
  id: Id; org_id: string; user_id: string; company_id: string;
  role: 'owner' | 'admin' | 'accountant' | 'data_entry' | 'viewer' | 'auditor';
  gst_registration_ids: string[] | null; voucher_type_ids: string[] | null;
}
export interface GstRegistrationsTable {
  id: Id; org_id: string; company_id: string; gstin: string; state_code: string;
  state_name: string; reg_type: string; label: string | null; active: Generated<boolean>;
}

export interface DB {
  orgs: OrgsTable;
  users: UsersTable;
  sessions: SessionsTable;
  companies: CompaniesTable;
  memberships: MembershipsTable;
  gst_registrations: GstRegistrationsTable;
}
