export type Role = 'owner' | 'admin' | 'accountant' | 'data_entry' | 'viewer' | 'auditor';
export type Permission =
  | 'dashboard.view' | 'voucher.create' | 'voucher.alter_any' | 'voucher.alter_own'
  | 'voucher.cancel' | 'voucher.reverse' | 'voucher.approve' | 'report.view' | 'masters.manage' | 'editlog.view'
  | 'company.manage' | 'users.manage' | 'apikeys.manage';

export const ROLES: Role[] = ['owner', 'admin', 'accountant', 'data_entry', 'viewer', 'auditor'];

const MANAGE: Permission[] = ['company.manage', 'users.manage', 'apikeys.manage'];
const ACCT: Permission[] = ['dashboard.view', 'voucher.create', 'voucher.alter_any', 'voucher.cancel', 'voucher.reverse', 'voucher.approve', 'report.view', 'masters.manage'];

// Wiring 0.4. data_entry gets alter_own (the table's "own only"); services enforce ownership.
export const PERMISSIONS: Record<Role, Permission[]> = {
  owner: [...ACCT, 'editlog.view', ...MANAGE],
  admin: [...ACCT, 'editlog.view', ...MANAGE],
  accountant: ACCT,
  data_entry: ['voucher.create', 'voucher.alter_own'],
  viewer: ['dashboard.view', 'report.view'],
  auditor: ['dashboard.view', 'report.view', 'editlog.view'],
};
